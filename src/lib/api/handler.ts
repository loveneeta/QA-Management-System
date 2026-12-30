import { NextRequest, NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { withTenantContext } from "@/db";
import { recordAuditEvent } from "@/lib/audit";
import { SignatureError } from "@/lib/auth/esignature";
import { hasPermission } from "@/lib/auth/roles";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { NOT_READY, operationsReady } from "@/lib/operations/ready";

/** A rule the person can understand and act on. Anything else becomes a general error. */
export class Refused extends Error { constructor(message: string, readonly status = 400) { super(message); } }
export const answer = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export type Caller = { tenantId: string; userId: string; roleId: string; isSuperAdmin: boolean; can: (permission: string) => boolean };
type Audit = { action: string; entityType: string; entityId: string; changes?: Record<string, unknown> };

/** Signs in, checks any one of the permissions, runs the work in one transaction, and records it. */
export async function handle(req: NextRequest, permissions: string[], work: (client: PoolClient, me: Caller) => Promise<{ body: unknown; status?: number; audit?: Audit } | NextResponse>, options: { needsOperations?: boolean } = {}): Promise<NextResponse> {
  const session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return answer({ error: "Unauthorized" }, 401);
  const { tenantId, userId, roleId, isSuperAdmin } = session.user, can = (p: string) => isSuperAdmin || hasPermission(roleId, p);
  if (!permissions.some(can)) return answer({ error: "Your role cannot do this." }, 403);
  try {
    const result = await withTenantContext({ tenantId, userId, isSuperAdmin }, async (client) => {
      if (options.needsOperations && !(await operationsReady(client))) throw new Refused(NOT_READY, 409);
      return work(client, { tenantId, userId, roleId, isSuperAdmin, can });
    });
    if (result instanceof NextResponse) return result;
    if (result.audit) await recordAuditEvent({ tenantId, userId, actorRole: roleId, ...result.audit });
    return answer(result.body, result.status);
  } catch (error) {
    if (error instanceof Refused) return answer({ error: error.message, notReady: error.message === NOT_READY || undefined }, error.status);
    if (error instanceof SignatureError) throw error;
    console.error(`${req.method} ${req.nextUrl.pathname}:`, error);
    return answer({ error: "This did not work. Try again." }, 500);
  }
}
export async function body<T>(req: NextRequest, schema: { safeParse: (v: unknown) => { success: boolean; data?: T } }, message: string): Promise<T> {
  const parsed = schema.safeParse(await req.json().catch(() => null)); if (!parsed.success) throw new Refused(message); return parsed.data as T;
}
export const isId = (v: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
