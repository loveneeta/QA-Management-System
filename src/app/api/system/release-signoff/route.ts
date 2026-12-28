import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { appPool } from "@/db";
import { confirmSigner, recordSignature, SignatureError, signatureErrorBody } from "@/lib/auth/esignature";
import { getProductionSigningKey } from "@/lib/security/envValidator";
import crypto from "crypto";
import { blockingChecks, runReadinessChecks, summarizeChecks } from "@/lib/security/readiness";

function resolveActualCommitSha(): string {
  if (process.env.VERCEL_GIT_COMMIT_SHA) return process.env.VERCEL_GIT_COMMIT_SHA;
  if (process.env.GIT_COMMIT_SHA) return process.env.GIT_COMMIT_SHA;
  try {
    const { execSync } = require("child_process");
    const sha = execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
    if (sha && sha.length >= 7) return sha;
  } catch {}
  return process.env.NODE_ENV === "production" ? "UNVERIFIED_BUILD_SHA" : "DEV_LOCAL_HEAD";
}

export async function POST(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Unauthorized or missing active company context" }, { status: 401 });
  }

  const allowedRoles = ["COMPANY_ADMIN", "PLATFORM_SUPER_ADMIN", "QA_MANAGER"];
  if (!allowedRoles.includes(session.user.roleId) && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: insufficient permissions for production release sign-off" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const { signerName, signerTitle, versionTag = "v1.0.0-PROD", notes = "", password } = body;

    if (!signerName || !signerTitle) {
      return NextResponse.json({ error: "signerName and signerTitle are required" }, { status: 400 });
    }

    const signer = await confirmSigner(
      req,
      { tenantId: session.user.tenantId, userId: session.user.userId, roleId: session.user.roleId },
      typeof password === "string" ? password.slice(0, 200) : undefined
    );

    // Cryptographic signing key retrieval (enforces min 32 chars and forbids hardcoded fallbacks)
    const signingKey = getProductionSigningKey();

    // Run the checks here and now. Nothing the browser says about them is used.
    const readiness = await runReadinessChecks({ tenantId: session.user.tenantId, fresh: true });
    const blocking = blockingChecks(readiness.checks);
    if (blocking.length) {
      return NextResponse.json(
        { error: `Release not signed. ${blocking.map((c) => `${c.name}: ${c.detail}`).join(". ")}`, checks: readiness.checks },
        { status: 412 }
      );
    }

    const timestamp = new Date().toISOString();
    const releaseId = `REL-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    const commitSha = resolveActualCommitSha();

    if (process.env.NODE_ENV === "production" && (commitSha === "UNVERIFIED_BUILD_SHA" || commitSha.length < 7)) {
      return NextResponse.json(
        { error: "Release authorization blocked: Valid Git commit SHA could not be verified in production environment." },
        { status: 412 }
      );
    }

    const certificatePayload = {
      releaseId,
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      signerName,
      signerTitle,
      versionTag,
      commitSha,
      notes,
      timestamp,
      environment: process.env.NODE_ENV || "production",
      readinessCheck: summarizeChecks(readiness.checks),
      checkedAt: readiness.checkedAt,
      checks: readiness.checks,
    };

    const signature = crypto
      .createHmac("sha256", signingKey)
      .update(JSON.stringify(certificatePayload))
      .digest("hex");

    // Immutably record in audit_logs
    const auditClient = await appPool.connect();
    try {
      await auditClient.query("BEGIN;");
      await auditClient.query("SELECT set_config('app.tenant_id', $1, true);", [session.user.tenantId]);
      await auditClient.query("SELECT set_config('app.user_id', $1, true);", [session.user.userId]);

      await auditClient.query(
        `INSERT INTO audit_logs (tenant_id, user_id, action, entity_type, entity_id, changes, ip_address)
         VALUES ($1, $2, 'PRODUCTION_RELEASE_SIGNED_OFF', 'system_release', $3, $4, $5);`,
        [
          session.user.tenantId,
          session.user.userId,
          releaseId,
          JSON.stringify({ ...certificatePayload, digitalSignature: signature }),
          req.headers.get("x-forwarded-for") || "127.0.0.1",
        ]
      );

      await recordSignature(auditClient, session.user.tenantId, signer, {
        entityType: "system_release", entityId: releaseId, meaning: `Signed off release ${versionTag}`, reason: notes,
      });

      await auditClient.query("COMMIT;");
    } catch (dbErr: any) {
      await auditClient.query("ROLLBACK;");
      throw dbErr;
    } finally {
      auditClient.release();
    }

    return NextResponse.json({
      success: true,
      certificate: {
        certificateId: releaseId,
        ...certificatePayload,
        digitalSignature: signature,
      },
    });
  } catch (err: any) {
    if (err instanceof SignatureError) {
      return NextResponse.json(signatureErrorBody(err), { status: err.status });
    }
    console.error("Error signing off production release:", err);
    return NextResponse.json({ error: "Failed to process release sign-off" }, { status: 500 });
  }
}
