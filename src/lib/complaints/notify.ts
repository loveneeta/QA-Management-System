import type { PoolClient } from "pg";

type Complaint = { id: string; title: string; owner_id: string | null; reporter_id: string | null };
type Messages = { owner?: string; reporter?: string; managers?: string };

/** What each person is told when a complaint moves, in words that say what they need to do. */
export function complaintUpdate(c: { title: string }, status: string, dismissed: boolean, due?: string): Messages {
  const name = `"${c.title}"`;
  switch (status) {
    case "assigned": return { owner: `You have been asked to fix ${name}${due ? ` by ${due}` : ""}.`, reporter: `${name} was accepted and is being fixed.` };
    case "in_progress": return { owner: `${name} needs more work.`, reporter: `${name} is being fixed.` };
    case "awaiting_qc": return { managers: `${name} is fixed and ready to check.`, reporter: `${name} is fixed and being checked.` };
    case "closed": return dismissed ? { reporter: `${name} was closed without action. Open it to see why.` } : { reporter: `${name} was fixed and closed.`, owner: `Your fix for ${name} was checked and closed.` };
    case "reopened": return { managers: `${name} was reopened.`, owner: `${name} was reopened.`, reporter: `${name} was reopened.` };
    default: return { reporter: `${name} is being reviewed.` };
  }
}

/** One message per person, never to the person who made the change. */
export async function notify(client: PoolClient, tenantId: string, c: Complaint, actorId: string, messages: Messages, key: string): Promise<void> {
  const to = new Map<string, string>();
  if (messages.managers) for (const m of (await client.query("SELECT user_id FROM tenant_memberships WHERE tenant_id=$1 AND status='active' AND role_id='QA_MANAGER'", [tenantId])).rows) to.set(m.user_id, messages.managers);
  if (messages.reporter && c.reporter_id) to.set(c.reporter_id, messages.reporter);
  if (messages.owner && c.owner_id) to.set(c.owner_id, messages.owner);
  to.delete(actorId);
  for (const [userId, message] of to) await client.query(
    `INSERT INTO quality_notifications(tenant_id,user_id,case_id,kind,message,dedupe_key) VALUES($1,$2,$3,'status_changed',$4,$5) ON CONFLICT(tenant_id,user_id,dedupe_key) DO NOTHING`,
    [tenantId, userId, c.id, message, key]);
}
