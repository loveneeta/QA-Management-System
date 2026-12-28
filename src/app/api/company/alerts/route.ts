import { NextRequest } from "next/server";
import { z } from "zod";
import { readAlerts, sendersFor, whatsappConfig } from "@/lib/alerts/deliver";
import { smtpConfig } from "@/lib/alerts/smtp";
import { body, handle, Refused } from "@/lib/api/handler";
import { operationsReady } from "@/lib/operations/ready";

const input = z.object({ email: z.boolean(), whatsapp: z.boolean() }).strict();
export const GET = (req: NextRequest) => handle(req, ["company:manage_settings"], async (c, me) => ({ body: { ...readAlerts((await c.query("SELECT settings FROM companies WHERE id=$1", [me.tenantId])).rows[0]?.settings), emailReady: !!smtpConfig(), whatsappReady: !!whatsappConfig(me.tenantId), databaseReady: await operationsReady(c) } }));

export const PATCH = (req: NextRequest) => handle(req, ["company:manage_settings"], async (c, me) => {
  const v = await body(req, input, "Choose which alerts to send.");
  if (v.email && !smtpConfig()) throw new Refused("Email is not set up on the server yet.", 409);
  if (v.whatsapp && !whatsappConfig(me.tenantId)) throw new Refused("WhatsApp is not set up on the server yet.", 409);
  await c.query("UPDATE companies SET settings=coalesce(settings,'{}'::jsonb)||jsonb_build_object('alerts',$2::jsonb),updated_at=now() WHERE id=$1", [me.tenantId, JSON.stringify(v)]);
  return { body: { success: true }, audit: { action: "ALERT_SETTINGS_UPDATED", entityType: "company", entityId: me.tenantId, changes: v } };
}, { needsOperations: true });

/** Sends one test message, only ever to the person asking. */
export const POST = (req: NextRequest) => handle(req, ["company:manage_settings"], async (c, me) => {
  const u = (await c.query("SELECT u.email,u.phone,co.name FROM users u,companies co WHERE u.id=$1 AND co.id=$2", [me.userId, me.tenantId])).rows[0], use = await sendersFor(c, me.tenantId, { email: true, whatsapp: true }), phone = String(u.phone || "").replace(/\D/g, ""), done: string[] = [];
  try { if (use.mail) { await use.mail({ to: u.email, subject: `${u.name}: test alert`, text: "Alerts from your quality system are working." }); done.push("email"); } if (use.whatsapp && phone.length >= 10) { await use.whatsapp(phone, "Alerts from your quality system are working."); done.push("WhatsApp"); } }
  catch (e) { throw new Refused(e instanceof Error ? e.message : "The test message was not sent.", 502); }
  if (!done.length) throw new Refused("Nothing is set up to send with yet.", 409);
  return { body: { sent: done } };
});
