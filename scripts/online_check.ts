import crypto from "node:crypto";
import pg from "pg";
import { smtpConfig } from "../src/lib/alerts/smtp";
import { verifyPassword } from "../src/lib/auth/password";
import { S3CompatibleStorageProvider } from "../src/lib/storage";
import { loadOnline, local, tls } from "./online_env";

/** npm run online:check. Tests the online settings, database, photo storage and website. It reads, except for one small test file that it deletes again. */
type Result = "PASS" | "WARN" | "FAIL"; let failed = 0, warned = 0;
const say = (r: Result, text: string) => { if (r === "FAIL") failed++; if (r === "WARN") warned++; console.log(`  [${r}] ${text}`); };
const verdict = (ok: unknown, good: string, bad: string, otherwise: Result = "FAIL") => say(ok ? "PASS" : otherwise, ok ? good : bad);
const why = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/:\/\/[^@\s]*@/g, "://***@").slice(0, 200);
const DEMO: [string, string][] = [["senior.qa@noblecrafts.com", "SeniorQA2026!"], ["admin@noblecrafts.com", "Password123!"], ["inspector@noblecrafts.com", "Password123!"], ["manager@heritagewood.com", "Password123!"], ["superadmin@platform.internal", "SuperAdmin2026!"]];
/** One table from each part of the app, so a half-updated database is noticed. */
const TABLES = ["companies", "qc_inspections", "manufacturing_plans", "quality_report_jobs", "production_logs", "controlled_documents", "customer_feedback", "qc_drawing_marks"];

async function settings(e: NodeJS.ProcessEnv) {
  console.log("\nSettings");
  verdict(e.APP_ENV === "production", "The app is marked as online", "APP_ENV must be production");
  verdict(/^https:\/\/[^/]+$/.test(e.APP_BASE_URL || "") && !/localhost|example\.com/.test(e.APP_BASE_URL!), "The web address is secure", "APP_BASE_URL must be your own https address, without a slash at the end");
  for (const name of ["SESSION_SECRET", "SESSION_SIGNING_KEY", "CRON_SECRET"]) verdict((e[name] || "").length >= 32 && new Set(e[name]).size > 8, `${name} is strong`, `${name} is missing or too short. Run npm run online:setup, or make a random one`);
  verdict(new Set([e.SESSION_SECRET, e.SESSION_SIGNING_KEY, e.CRON_SECRET]).size === 3, "The three secrets are different", "Use a different value for each of the three secrets");
  verdict(smtpConfig(e), "Email is set up", "No email account yet: password resets and email alerts will not be sent", "WARN");
  const wa = ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_TENANT_ID", "WHATSAPP_GRAPH_VERSION"], have = wa.filter((n) => e[n]).length;
  if (have) verdict(have === wa.length, "WhatsApp is set up", `WhatsApp is half set up. Missing: ${wa.filter((n) => !e[n]).join(", ")}`);
}

async function database(e: NodeJS.ProcessEnv) {
  console.log("\nDatabase");
  const admin = e.DATABASE_ADMIN_URL, app = e.DATABASE_APP_URL; if (!admin || !app) return say("FAIL", "DATABASE_ADMIN_URL and DATABASE_APP_URL are needed. Run npm run online:setup");
  verdict(!local(admin) && !local(app), "It is an online database", "This is a database on this computer, not an online one", "WARN");
  verdict([admin, app].every((u) => local(u) || /sslmode=(require|verify-full)/.test(u)), "Connections are encrypted", "Add sslmode=require to both database addresses");
  const a = new pg.Client({ connectionString: admin, ssl: tls(admin) }), b = new pg.Client({ connectionString: app, ssl: tls(app) });
  try {
    await a.connect(); await b.connect(); const start = Date.now(); await b.query("SELECT 1"); say("PASS", `Both database users can sign in (${Date.now() - start} ms from this computer)`);
    const role = async (c: pg.Client) => (await c.query("SELECT rolsuper s,rolbypassrls b FROM pg_roles WHERE rolname=current_user")).rows[0], ar = await role(a), br = await role(b);
    verdict(!br.s && !br.b, "The app's own user cannot see past company separation", "The user in DATABASE_APP_URL can bypass company separation. It must be qa_app_user"); verdict(ar.s || ar.b, "The owner user can manage every company", "The user in DATABASE_ADMIN_URL needs BYPASSRLS, or sign-in and the Companies page will not work");
    const missing = (await a.query("SELECT t FROM unnest($1::text[]) t WHERE to_regclass('public.'||t) IS NULL", [TABLES])).rows.map((r) => r.t); verdict(!missing.length, "All parts of the database are there", `Missing: ${missing.join(", ")}. Run the setup, or the db:migrate scripts on an older database`);
    if (missing.includes("companies")) return;
    const open = (await a.query("SELECT c.relname FROM pg_class c JOIN pg_attribute x ON x.attrelid=c.oid AND x.attname='tenant_id' AND NOT x.attisdropped WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND NOT (c.relrowsecurity AND c.relforcerowsecurity) AND c.relname<>'sessions'")).rows.map((r) => r.relname); verdict(!open.length, "Company separation is on for every table", `Company separation is off for: ${open.join(", ")}`);
    verdict((await a.query("SELECT 1 FROM pg_trigger WHERE tgname='trg_prevent_audit_log_mutation' AND tgenabled<>'D'")).rowCount, "The activity log cannot be changed", "The protection of the activity log is missing");
    verdict((await b.query("SELECT count(*)::int n FROM companies")).rows[0].n === 0, "Without signing in, the app's user sees no company", "The app's user can read companies without signing in");
    const users = (await a.query("SELECT email,password_hash,status FROM users WHERE lower(email)=ANY($1::text[])", [DEMO.map(([m]) => m)])).rows, bad: string[] = [];
    for (const u of users) if (u.status === "active" && (await verifyPassword(DEMO.find(([m]) => m === u.email.toLowerCase())![1], u.password_hash))) bad.push(u.email);
    verdict(!bad.length, "No demo account with a known password", `Anyone can sign in with these demo accounts: ${bad.join(", ")}. Turn them off or change their passwords`);
    const n = (await a.query("SELECT (SELECT count(*)::int FROM companies WHERE status='active') companies,(SELECT count(DISTINCT user_id)::int FROM tenant_memberships WHERE role_id='COMPANY_ADMIN' AND status='active') admins")).rows[0]; verdict(n.companies && n.admins, `${n.companies} active ${n.companies === 1 ? "company" : "companies"}, ${n.admins} ${n.admins === 1 ? "administrator" : "administrators"}`, "There is no company with an administrator yet. Run npm run online:setup"); if (n.companies > 50) say("WARN", "That is a lot of companies. Were test companies copied online?");
  } catch (error) { say("FAIL", `The database could not be checked: ${why(error)}`); } finally { await a.end().catch(() => {}); await b.end().catch(() => {}); }
}

async function storage(e: NodeJS.ProcessEnv) {
  console.log("\nPhoto storage");
  const bucket = e.S3_BUCKET, accessKeyId = e.S3_ACCESS_KEY_ID, secretAccessKey = e.S3_SECRET_ACCESS_KEY, type = (e.STORAGE_PROVIDER || "").toLowerCase();
  if (!bucket || !accessKeyId || !secretAccessKey || !["s3", "r2"].includes(type)) return say("FAIL", "STORAGE_PROVIDER, S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are needed. Without them no photo or drawing can be saved");
  if (type === "r2" && !e.S3_ENDPOINT) return say("FAIL", "S3_ENDPOINT is needed for Cloudflare R2");
  let last = ""; const store = new S3CompatibleStorageProvider({ bucket, accessKeyId, secretAccessKey, endpoint: e.S3_ENDPOINT || undefined, region: e.S3_REGION || undefined, providerType: type as "s3" | "r2", customFetch: ((u: string, i?: RequestInit) => { last = String(u); return fetch(u, { ...i, signal: AbortSignal.timeout(20_000) }); }) as typeof fetch });
  const file = { tenantId: "online-check", subfolder: "check", fileName: `${crypto.randomUUID()}.txt` }, content = Buffer.from(`check ${file.fileName}`); let saved = false;
  try {
    await store.saveFile({ ...file, buffer: content, mimeType: "text/plain" }); saved = true; verdict((await store.getFile(file))?.buffer.equals(content), "A test file was saved and read back unchanged", "The test file came back different");
    const anyone = await fetch(last, { signal: AbortSignal.timeout(20_000) }).then((r) => r.status).catch(() => 0); verdict(anyone !== 200, "Strangers cannot open files", "The bucket is PUBLIC: anyone with a link can open your photos. Turn public access off");
  } catch (error) { say("FAIL", `Photo storage did not work: ${why(error)}`); } finally { if (saved) verdict(await store.deleteFile(file).catch(() => false), "The test file was deleted", `The key cannot delete files. Remove ${file.fileName} yourself`, "WARN"); }
}

async function website(e: NodeJS.ProcessEnv) {
  console.log("\nWebsite"); const base = e.APP_BASE_URL || ""; if (!/^https?:\/\//.test(base)) return say("FAIL", "No web address to test");
  const get = (p: string) => fetch(base + p, { redirect: "manual", signal: AbortSignal.timeout(30_000) });
  let health: Response; try { health = await get("/api/health"); } catch (error) { return say("WARN", `${base} does not answer yet (${why(error)}). Run this again once the app is online`); }
  verdict(health.status === 200, "The app is running", `The app answered ${health.status}`); verdict((await get("/api/ready")).status === 200, "The app reaches its database", "The app cannot reach its database. Check the database settings at your host");
  const page = await get("/login"), html = await page.text(); verdict(page.status === 200, "The sign-in page opens", `The sign-in page answered ${page.status}`); verdict(!/Demo accounts/.test(html), "No demo buttons on the sign-in page", "The sign-in page shows demo accounts: the app is running in development mode");
  const lacking = ["strict-transport-security", "content-security-policy", "x-frame-options", "x-content-type-options"].filter((h) => !page.headers.get(h)); verdict(!lacking.length, "Browser protections are on", `Missing: ${lacking.join(", ")}`); verdict(!/unsafe-eval/.test(page.headers.get("content-security-policy") || ""), "Running in production mode", "The app is running in development mode");
  if (base.startsWith("https://")) { const plain = await fetch(base.replace("https://", "http://"), { redirect: "manual", signal: AbortSignal.timeout(20_000) }).then((r) => r.status).catch(() => 0); verdict(plain === 0 || (plain >= 300 && plain < 400), "The unsecured address is closed or sends people to https", `http answers ${plain}. Turn on "always use https" at your host`); }
  verdict((await get("/api/cron/jobs")).status === 401, "Scheduled jobs refuse strangers", "The scheduled jobs address is not protected"); verdict((await get("/api/orders")).status === 401, "Records need a sign-in", "Records can be read without signing in");
}

async function main() {
  loadOnline(); const e = process.env; console.log("\n  IS THE ONLINE COPY READY?"); await settings(e); await database(e); await storage(e); await website(e);
  console.log(`\n${failed ? `Not ready: ${failed} ${failed === 1 ? "problem" : "problems"} to fix` : "Ready"}${warned ? `, ${warned} to look at` : ""}.\n`); process.exit(failed ? 1 : 0);
}
main().catch((error) => { console.error("The check stopped:", why(error)); process.exit(1); });
