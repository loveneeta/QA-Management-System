import type { PoolClient } from "pg";
import { adminPool, withTenantContext } from "@/db";
import { sendMail, smtpConfig, type Mail } from "@/lib/alerts/smtp";
import { noticeHref } from "@/lib/notify";
import { operationsReady } from "@/lib/operations/ready";

export type AlertSettings = { email: boolean; whatsapp: boolean };
export const readAlerts = (settings: unknown): AlertSettings => { const a = (settings as { alerts?: Partial<AlertSettings> } | null)?.alerts; return { email: a?.email === true, whatsapp: a?.whatsapp === true }; };

/** WhatsApp only lets a business write first with a template that Meta has approved. Its single variable is the message. */
export function whatsappConfig(tenantId: string, env = process.env) {
  const { WHATSAPP_ACCESS_TOKEN: token, WHATSAPP_GRAPH_VERSION: version, WHATSAPP_ALERT_TEMPLATE: template } = env;
  return env.WHATSAPP_TENANT_ID === tenantId && token && version && /^v\d+\.\d+$/.test(version) && template ? { token, version, template, language: env.WHATSAPP_ALERT_LANGUAGE || "en" } : null;
}
async function sendWhatsApp(cfg: NonNullable<ReturnType<typeof whatsappConfig>>, phoneNumberId: string, to: string, text: string) {
  const r = await fetch(`https://graph.facebook.com/${cfg.version}/${phoneNumberId}/messages`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000), headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to, type: "template", template: { name: cfg.template, language: { code: cfg.language }, components: [{ type: "body", parameters: [{ type: "text", text: text.replace(/\s+/g, " ").slice(0, 900) }] }] } }) });
  if (!r.ok) throw new Error(`WhatsApp refused the message (${r.status}).`);
}
export type Senders = { mail?: (m: Mail) => Promise<void>; whatsapp?: (to: string, text: string) => Promise<void> };
/** What can actually be sent for this company right now: switched on by an admin and configured on the server. */
export async function sendersFor(client: PoolClient, tenantId: string, on: AlertSettings): Promise<Senders> {
  const smtp = on.email ? smtpConfig() : null, wa = on.whatsapp ? whatsappConfig(tenantId) : null;
  const channel = wa && (await client.query("SELECT phone_number_id FROM whatsapp_channels WHERE tenant_id=$1 AND enabled ORDER BY created_at LIMIT 1", [tenantId])).rows[0]?.phone_number_id;
  return { ...(smtp ? { mail: (m: Mail) => sendMail(smtp, m) } : {}), ...(wa && channel ? { whatsapp: (to: string, text: string) => sendWhatsApp(wa, channel, to, text) } : {}) };
}

/** Sends one waiting notice. Returns false when none is left. Read notices and ones over a day old are not sent. */
async function sendNext(tenantId: string, tried: string[], pick: (client: PoolClient, on: AlertSettings) => Promise<Senders>): Promise<boolean> {
  return withTenantContext({ tenantId }, async (c) => {
    const n = (await c.query(`SELECT n.id,n.message,n.case_id,n.dedupe_key,q.kind case_kind,u.email,u.full_name,regexp_replace(coalesce(u.phone,''),'[^0-9]','','g') phone,co.name company,co.settings FROM quality_notifications n JOIN users u ON u.id=n.user_id AND u.status='active'
      JOIN tenant_memberships m ON m.user_id=n.user_id AND m.tenant_id=n.tenant_id AND m.status='active' JOIN companies co ON co.id=n.tenant_id LEFT JOIN quality_cases q ON q.id=n.case_id
      WHERE n.tenant_id=$1 AND n.sent_at IS NULL AND n.read_at IS NULL AND n.send_attempts<4 AND n.created_at>now()-interval '1 day' AND n.id<>ALL($2::uuid[]) ORDER BY n.send_attempts,n.created_at FOR UPDATE OF n SKIP LOCKED LIMIT 1`, [tenantId, tried])).rows[0];
    if (!n) return false;
    // At most one try per run, so a mail server that is down gets minutes to recover.
    tried.push(n.id);
    const use = await pick(c, readAlerts(n.settings));
    if (!use.mail && !use.whatsapp) return false;
    const href = noticeHref(n.dedupe_key, n.case_id, n.case_kind), link = href && process.env.APP_BASE_URL ? new URL(href, process.env.APP_BASE_URL).toString() : null;
    const tries = await Promise.allSettled([use.mail?.({ to: n.email, subject: `${n.company}: ${n.message.slice(0, 90)}`, text: `Hello ${n.full_name},\n\n${n.message}\n${link ? `\n${link}\n` : ""}\n${n.company} quality system` }), use.whatsapp && n.phone.length >= 10 ? use.whatsapp(n.phone, n.message) : undefined]);
    const failed = tries.filter((t): t is PromiseRejectedResult => t.status === "rejected");
    for (const f of failed) console.error("Alert not delivered:", f.reason instanceof Error ? f.reason.message : "unknown error");
    // One channel getting through is enough; trying again would repeat the message on that channel.
    if (failed.length < [use.mail, use.whatsapp && n.phone.length >= 10].filter(Boolean).length) await c.query("UPDATE quality_notifications SET sent_at=now() WHERE id=$1", [n.id]); else await c.query("UPDATE quality_notifications SET send_attempts=send_attempts+1 WHERE id=$1", [n.id]);
    return true;
  });
}
export async function runAlertQueue(only?: string, pick?: Senders): Promise<number> {
  const client = await adminPool.connect(); let tenants: string[];
  try { if (!(await operationsReady(client))) return 0; tenants = (await client.query("SELECT id FROM companies WHERE status='active' AND (settings->'alerts'->>'email'='true' OR settings->'alerts'->>'whatsapp'='true') AND ($1::uuid IS NULL OR id=$1)", [only || null])).rows.map((r) => r.id); } finally { client.release(); }
  let sent = 0;
  for (const t of tenants) { const tried: string[] = []; for (let i = 0; i < 100; i++) { if (!(await sendNext(t, tried, async (c, on) => (pick ? { mail: on.email ? pick.mail : undefined, whatsapp: on.whatsapp ? pick.whatsapp : undefined } : sendersFor(c, t, on))))) break; sent++; } }
  return sent;
}
