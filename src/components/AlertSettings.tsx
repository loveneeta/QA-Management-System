"use client";

import { useCallback, useEffect, useState } from "react";
import { sendJson } from "@/components/RecordForm";

type State = { email: boolean; whatsapp: boolean; emailReady: boolean; whatsappReady: boolean; databaseReady: boolean };
export function AlertSettings() {
  const [state, setState] = useState<State | null>(null);
  const [text, setText] = useState<{ tone: "ok" | "error"; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { const r = await fetch("/api/company/alerts", { cache: "no-store" }); if (r.ok) setState(await r.json()); }, []);
  useEffect(() => { load().catch(() => {}); }, [load]);
  if (!state) return null;
  const run = async (work: () => Promise<string>) => { setBusy(true); setText(null); try { setText({ tone: "ok", message: await work() }); await load(); } catch (e) { setText({ tone: "error", message: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); } };
  const set = (patch: Partial<State>) => run(async () => { await sendJson("/api/company/alerts", "PATCH", { email: state.email, whatsapp: state.whatsapp, ...patch }); return "Saved."; });
  return <section className="panel space-y-3" aria-labelledby="alerts-title"><h2 id="alerts-title" className="panel-title">Alerts outside the app</h2><p className="hint">Sends each person their own unread notifications: work to do, decisions, and orders on hold.</p>
    <label className="check-row"><input type="checkbox" checked={state.email} disabled={busy || !state.databaseReady || (!state.emailReady && !state.email)} onChange={(e) => void set({ email: e.target.checked })}/>Email{!state.emailReady && <span className="hint">Mail account not set up on the server yet</span>}</label>
    <label className="check-row"><input type="checkbox" checked={state.whatsapp} disabled={busy || !state.databaseReady || (!state.whatsappReady && !state.whatsapp)} onChange={(e) => void set({ whatsapp: e.target.checked })}/>WhatsApp{!state.whatsappReady && <span className="hint">WhatsApp Business account and approved template not set up yet</span>}</label>
    {!state.databaseReady && <p className="alert is-warn">This is built, but it needs one database update before it can be used.</p>}{text && <p role="status" className={`alert is-${text.tone}`}>{text.message}</p>}
    {(state.emailReady || state.whatsappReady) && <button type="button" className="btn" disabled={busy} onClick={() => void run(async () => { const r = await sendJson<{ sent: string[] }>("/api/company/alerts", "POST", {}); return `Test sent to you by ${r.sent.join(" and ")}.`; })}>Send me a test</button>}</section>;
}
