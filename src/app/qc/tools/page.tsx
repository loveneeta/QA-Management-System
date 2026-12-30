"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { RecordForm, sendJson } from "@/components/RecordForm";

type Tool = { id: string; code: string; name: string; location: string | null; interval_days: number; status: string; due_on: string | null; state: "ok" | "soon" | "overdue" | "never" | "failed" | "retired" };
type Check = { id: string; tool_id: string; calibrated_on: string; due_on: string; result: string; done_by: string; certificate_no: string | null; notes: string | null };
const STATE: Record<Tool["state"], [string, string]> = { ok: ["ok", "In date"], soon: ["warn", "Due soon"], overdue: ["bad", "Overdue"], never: ["bad", "Never calibrated"], failed: ["bad", "Failed, do not use"], retired: ["info", "Retired"] };
const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }), today = () => new Date().toLocaleDateString("en-CA");
export default function ToolsPage() {
  const [data, setData] = useState<{ tools: Tool[]; history: Check[]; canManage: boolean } | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<{ what: "add" | "edit" | "check"; tool?: Tool } | null>(null);
  const load = useCallback(async () => { try { const r = await fetch("/api/tools", { cache: "no-store" }), d = await r.json(); if (!r.ok) throw new Error(d.error); setData(d); setError(""); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } }, []);
  useEffect(() => { void load(); }, [load]);
  const t = open?.tool, bad = data?.tools.filter((x) => ["overdue", "never", "failed"].includes(x.state)).length || 0;
  return <main className="space-y-5"><header className="page-head"><div><h1>Measuring tools</h1><p>Tapes, calipers and gauges, and when each was last calibrated.</p></div>{data?.canManage && <div className="actions"><button type="button" className="btn is-primary" onClick={() => setOpen({ what: "add" })}><Plus size={17}/>Add tool</button></div>}</header>
    {error && <p role="alert" className="alert is-warn">{error}</p>}{bad > 0 && <p className="alert is-error">{bad} {bad === 1 ? "tool must" : "tools must"} not be used until calibrated.</p>}
    {!data ? !error && <p role="status">Loading…</p> : !data.tools.length ? <p className="alert">No tools yet. Add each tape, caliper and gauge inspectors use.</p> : <ul className="record-list">{data.tools.map((x) => { const logs = data.history.filter((h) => h.tool_id === x.id); return <li key={x.id} className="record-row is-top"><span className="flex-1"><strong>{x.name}</strong><small>{[x.code, x.location, `every ${x.interval_days} days`].filter(Boolean).join(" · ")}</small>{x.due_on && <small>Next calibration {day(x.due_on)}</small>}
        {logs.length > 0 && <details><summary>{logs.length} {logs.length === 1 ? "calibration" : "calibrations"}</summary><ul className="log-lines">{logs.map((h) => <li key={h.id}><span>{day(h.calibrated_on)}: <strong>{h.result === "pass" ? "Passed" : "Failed"}</strong>, {h.done_by}{h.certificate_no ? `, certificate ${h.certificate_no}` : ""}{h.notes ? `. ${h.notes}` : ""}</span></li>)}</ul></details>}</span>
        <span className="record-end"><span className={`pill is-${STATE[x.state][0]}`}>{STATE[x.state][1]}</span>{data.canManage && <>{x.status === "active" && <button type="button" className="btn" onClick={() => setOpen({ what: "check", tool: x })}>Record calibration</button>}<button type="button" className="btn" onClick={() => setOpen({ what: "edit", tool: x })}>Edit</button></>}</span></li>; })}</ul>}
    {(open?.what === "add" || open?.what === "edit") && <RecordForm title={t ? `Edit ${t.code}` : "Add tool"} onClose={() => setOpen(null)} fields={[...(t ? [] : [{ name: "code", label: "Tool number", required: true, maxLength: 50, placeholder: "CAL-01" }]), { name: "name", label: "Name", required: true, minLength: 2, maxLength: 150, value: t?.name, placeholder: "Digital caliper 150 mm" }, { name: "location", label: "Kept at", maxLength: 150, value: t?.location }, { name: "intervalDays", label: "Calibrate every (days)", type: "number", required: true, min: 1, max: 3650, value: t?.interval_days || 365 }, ...(t ? [{ name: "active", label: "In use", type: "checkbox" as const, value: t.status === "active" }] : [])]}
      save={async (v) => { await sendJson(t ? `/api/tools/${t.id}` : "/api/tools", t ? "PATCH" : "POST", v); await load(); }}/>}
    {open?.what === "check" && t && <RecordForm title={`Calibration of ${t.code}`} onClose={() => setOpen(null)} fields={[{ name: "calibratedOn", label: "Calibrated on", type: "date", required: true, max: today(), value: today() }, { name: "result", label: "Result", type: "select", required: true, value: "pass", options: [{ value: "pass", label: "Passed" }, { value: "fail", label: "Failed" }] }, { name: "doneBy", label: "Done by", required: true, minLength: 2, maxLength: 150, placeholder: "Person or laboratory" }, { name: "certificateNo", label: "Certificate number", maxLength: 100 }, { name: "dueOn", label: "Next due (optional)", type: "date" }, { name: "notes", label: "Notes", type: "textarea", maxLength: 1000 }]}
      save={async (v) => { await sendJson(`/api/tools/${t.id}`, "POST", v); await load(); }}/>}
  </main>;
}
