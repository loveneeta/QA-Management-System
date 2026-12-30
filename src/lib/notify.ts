import type { PoolClient } from "pg";

type Target = { type: "inspection" | "rework" | "rejection" | "order" | "clearance"; id: string };
/** The page a notice opens. The target is kept in the notice's key, so no extra column is needed. */
export function noticeHref(key: string | null, caseId: string | null, kind?: string | null): string | null {
  if (caseId) return kind === "capa" ? `/quality/${caseId}` : `/complaints/${caseId}`;
  if (key?.startsWith("training:")) return "/iso?tab=training";
  const iso = /^iso:([a-z]+):/.exec(key || ""); if (iso) return `/iso?tab=${iso[1]}`;
  const [, type, id] = /^(inspection|rework|rejection|order|clearance):([0-9a-f-]{36})/.exec(key || "") || [];
  return type === "inspection" ? `/qc/inspection/${id}` : type === "rework" ? `/workspace/rework?reworkId=${id}` : type === "rejection" ? "/workspace/rework?tab=rejections" : type === "order" ? `/orders?order=${id}` : type === "clearance" ? "/workspace/final_qc" : null;
}
/** Tells people about work. Never the person who caused it, and never twice for the same event. */
export async function tell(client: PoolClient, tenantId: string, actorId: string, to: { users?: (string | null | undefined)[]; roles?: string[] }, message: string, target: Target, event: string): Promise<void> {
  await client.query(`INSERT INTO quality_notifications(tenant_id,user_id,kind,message,dedupe_key)
    SELECT $1,m.user_id,$2,$3,$4 FROM tenant_memberships m WHERE m.tenant_id=$1 AND m.status='active' AND m.user_id<>$5 AND (m.user_id=ANY($6::uuid[]) OR m.role_id=ANY($7::text[]))
    ON CONFLICT (tenant_id,user_id,dedupe_key) DO NOTHING`, [tenantId, target.type, message, `${target.type}:${target.id}:${event}`, actorId, (to.users || []).filter(Boolean), to.roles || []]);
}
