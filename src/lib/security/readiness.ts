import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import * as argon2 from "@node-rs/argon2";
import { NextRequest } from "next/server";
import { adminPool, appPool } from "@/db";
import { getStorageProvider } from "@/lib/storage";
import { rateLimiter } from "@/lib/security/rateLimiter";
import { SECURITY_HEADERS } from "@/lib/security/headers";
import { middleware } from "@/middleware";

/** `untested` means the check could not run. It is never counted as a pass. */
export type CheckStatus = "passed" | "warning" | "failed" | "untested";
export interface ReadinessCheck { id: string; name: string; status: CheckStatus; detail: string }
export interface ReadinessReport { checkedAt: string; dbLatencyMs: number | null; checks: ReadinessCheck[] }

type Outcome = { status: CheckStatus; detail: string };
const PROTECTED_TABLES = ["companies", "products", "production_orders", "qc_inspections", "rework_orders", "qc_evidence", "audit_logs", "qc_dispatch_clearances"];
const LATENCY_BUDGET_MS = 100;
const LATENCY_LIMIT_MS = 1000;
const MIN_TABLES = 20;
const MIN_ROLES = 8;

const verdict = (ok: boolean, detail: string): Outcome => ({ status: ok ? "passed" : "failed", detail });

// Hashing is deliberately slow, so page refreshes reuse a recent result. Sign-off always asks for a fresh one.
let hashProbe: { ok: boolean; at: number } | null = null;

async function passwordHashing(fresh: boolean): Promise<Outcome> {
  if (fresh || !hashProbe || Date.now() - hashProbe.at > 10 * 60 * 1000) {
    const probe = await argon2.hash("readiness-probe", { memoryCost: 19456, timeCost: 2, parallelism: 1 });
    const ok = (await argon2.verify(probe, "readiness-probe")) && !(await argon2.verify(probe, "wrong-value"));
    hashProbe = { ok, at: Date.now() };
  }
  return verdict(hashProbe.ok, hashProbe.ok ? "Argon2 accepted a matching value and refused a wrong one" : "Argon2 gave a wrong result");
}

async function rateLimiting(): Promise<Outcome> {
  const key = `readiness:${crypto.randomUUID()}`;
  try {
    const first = await rateLimiter.check(key, { windowMs: 60_000, max: 1 });
    const second = await rateLimiter.check(key, { windowMs: 60_000, max: 1 });
    if (!first.allowed || second.allowed) return verdict(false, "The limiter did not refuse a request over its limit");
    // The limiter silently falls back to memory, which is not shared between servers.
    const stored = (await appPool.query("SELECT 1 FROM rate_limit_entries WHERE key = $1", [key])).rowCount;
    return stored
      ? verdict(true, "A second request over a limit of one was refused, using the shared database counter")
      : { status: "warning", detail: "Requests over the limit are refused, but only by an in-memory counter that is not shared between servers" };
  } finally {
    await rateLimiter.reset(key);
  }
}

async function securityHeaders(): Promise<Outcome> {
  const response = await middleware(new NextRequest("http://localhost/login"));
  const missing = SECURITY_HEADERS.filter((h) => response.headers.get(h.key) !== h.value).map((h) => h.key);
  return verdict(!missing.length, missing.length ? `Missing from the page response: ${missing.join(", ")}` : `All ${SECURITY_HEADERS.length} headers present on a page response`);
}

async function evidenceStorage(tenantId: string | null): Promise<Outcome> {
  if (!tenantId) return { status: "untested", detail: "Select a company to test its evidence storage" };
  const storage = getStorageProvider();
  const file = { tenantId, subfolder: "readiness-check", fileName: `${crypto.randomUUID()}.txt` };
  const content = Buffer.from(`readiness ${file.fileName}`);
  await storage.saveFile({ ...file, buffer: content, mimeType: "text/plain" });
  let matches = false;
  let removed = false;
  try {
    matches = !!(await storage.getFile(file))?.buffer.equals(content);
  } finally {
    removed = await storage.deleteFile(file);
  }
  return verdict(matches && removed, matches && removed
    ? `A test file was written, read back unchanged and deleted (${storage.providerType} storage)`
    : `${matches ? "The test file could not be deleted" : "The test file did not read back unchanged"} (${storage.providerType} storage)`);
}

async function recoveryDrill(): Promise<Outcome> {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(process.cwd(), "backups", "dr_manifest.json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return { status: "untested", detail: "No backup and restore drill on record. Run 'npm run db:drill'." };
  }
  const manifest = JSON.parse(raw);
  const when = manifest.executedAt ? `on ${String(manifest.executedAt).slice(0, 10)}` : "on an unrecorded date";
  return verdict(manifest.success === true, manifest.success === true
    ? `Last recorded drill, ${when}, restored ${manifest.tablesVerified?.length ?? 0} tables. The drill was not repeated for this check.`
    : `The last recorded drill, ${when}, failed`);
}

/** Runs every release check now, on the server. A check that throws is reported as failed. */
export async function runReadinessChecks({ tenantId, fresh = false }: { tenantId: string | null; fresh?: boolean }): Promise<ReadinessReport> {
  let dbLatencyMs: number | null = null;
  const attempt = async (id: string, name: string, run: () => Outcome | Promise<Outcome>): Promise<ReadinessCheck> => {
    try {
      return { id, name, ...(await run()) };
    } catch (error) {
      console.error(`Readiness check ${id} failed:`, error);
      return { id, name, status: "failed", detail: "The check could not be completed because of an error" };
    }
  };

  // Measured first and alone, so the other checks do not slow it down.
  const latency = await attempt("db_latency", "Database response time", async () => {
    const start = Date.now();
    await appPool.query("SELECT 1;");
    dbLatencyMs = Date.now() - start;
    return {
      status: dbLatencyMs < LATENCY_BUDGET_MS ? "passed" : dbLatencyMs <= LATENCY_LIMIT_MS ? "warning" : "failed",
      detail: `${dbLatencyMs} ms (target under ${LATENCY_BUDGET_MS} ms, limit ${LATENCY_LIMIT_MS} ms)`,
    };
  });
  const pool = await attempt("connection_pooling", "Database connection queue", () => ({
    status: appPool.waitingCount === 0 ? "passed" : "warning",
    detail: `${appPool.waitingCount} waiting, ${appPool.idleCount} idle, ${appPool.totalCount} open`,
  }));

  const checks = await Promise.all([
    attempt("rls_isolation", "Company data separation (row-level security)", async () => {
      const enabled = (await adminPool.query(
        `SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity AND c.relname = ANY($1)`, [PROTECTED_TABLES])).rows[0].n;
      return verdict(enabled === PROTECTED_TABLES.length, `Switched on for ${enabled} of ${PROTECTED_TABLES.length} core tables`);
    }),
    attempt("audit_immutability", "Audit log protection", async () => {
      const active = (await adminPool.query(
        `SELECT 1 FROM pg_trigger WHERE tgname = 'trg_prevent_audit_log_mutation' AND tgrelid = 'audit_logs'::regclass AND tgenabled <> 'D'`)).rowCount;
      return verdict(!!active, active ? "The trigger that blocks edits and deletions is switched on" : "The trigger that blocks edits and deletions is missing or switched off");
    }),
    attempt("schema_tables", "Database tables", async () => {
      const count = (await adminPool.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'")).rows[0].n;
      return verdict(count >= MIN_TABLES, `${count} tables found (at least ${MIN_TABLES} expected)`);
    }),
    attempt("rbac_matrix", "User roles", async () => {
      const count = (await adminPool.query("SELECT count(*)::int AS n FROM roles")).rows[0].n;
      return verdict(count >= MIN_ROLES, `${count} roles found (at least ${MIN_ROLES} expected)`);
    }),
    attempt("rate_limiting", "Request rate limiting", rateLimiting),
    attempt("security_headers", "Browser security headers", securityHeaders),
    attempt("auth_argon2", "Password hashing", () => passwordHashing(fresh)),
    attempt("evidence_privacy", "Evidence storage", () => evidenceStorage(tenantId)),
    attempt("disaster_recovery", "Backup and restore drill", recoveryDrill),
  ]);
  return { checkedAt: new Date().toISOString(), dbLatencyMs, checks: [...checks, latency, pool] };
}

/** Checks that stop a release: anything that failed or could not be run. Warnings are recorded but do not block. */
export function blockingChecks(checks: ReadinessCheck[]): ReadinessCheck[] {
  return checks.filter((c) => c.status === "failed" || c.status === "untested");
}

/** Plain count of what happened, for example "10 of 11 checks passed, 1 warning". */
export function summarizeChecks(checks: ReadinessCheck[]): string {
  const count = (status: CheckStatus) => checks.filter((c) => c.status === status).length;
  const warnings = count("warning");
  return [`${count("passed")} of ${checks.length} checks passed`, warnings && `${warnings} warning${warnings === 1 ? "" : "s"}`,
    count("failed") && `${count("failed")} failed`, count("untested") && `${count("untested")} not tested`].filter(Boolean).join(", ");
}
