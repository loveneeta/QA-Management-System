"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { RecordForm, sendJson, type FormField } from "@/components/RecordForm";

type Visit = { id: string; order_number: string; customer_name: string | null; planned_on: string | null; inspected_on: string | null; inspector: string; agency: string | null; result: "pending" | "passed" | "failed" | "waived"; report_no: string | null; notes: string | null; late: boolean };
const RESULT = { pending: ["warn", "Waiting"], passed: ["ok", "Passed"], failed: ["bad", "Failed"], waived: ["info", "Not needed"] } as const;
const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
/** The buyer's own check, or their agency's, before goods leave. Shipping waits until it has passed. */
export function BuyerInspections() {
  const [data, setData] = useState<{ visits: Visit[]; canManage: boolean } | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<Visit | "new" | null>(null);
  const load = useCallback(async () => { try { const r = await fetch("/api/buyer-inspections", { cache: "no-store" }), d = await r.json(); if (!r.ok) throw new Error(d.error); setData(d); setError(""); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } }, []);
  useEffect(() => { void load(); }, [load]);
  const v = open && open !== "new" ? open : null;
  const who: FormField[] = [{ name: "inspector", label: "Inspector", required: true, minLength: 2, maxLength: 150, value: v?.inspector }, { name: "agency", label: "Buyer or agency", maxLength: 150, value: v?.agency, placeholder: "Buyer's QC, SGS, QIMA" }, { name: "plannedOn", label: "Planned date", type: "date", value: v?.planned_on }];
  return <section className="space-y-4"><div className="toolbar"><p className="hint">Orders listed here cannot ship until the buyer has passed them.</p>{data?.canManage && <button type="button" className="btn is-primary" onClick={() => setOpen("new")}><Plus size={16}/>Plan buyer inspection</button>}</div>
    {error && <p role="alert" className="alert is-warn">{error}</p>}
    {!data ? !error && <p role="status">Loading…</p> : !data.visits.length ? <p className="alert">No buyer inspections planned.</p> : <ul className="record-list">{data.visits.map((x) => <li key={x.id} className="record-row"><span className="flex-1"><strong>{x.order_number}</strong><small>{[x.customer_name, x.inspector, x.agency].filter(Boolean).join(" · ")}</small><small>{x.inspected_on ? `Inspected ${day(x.inspected_on)}` : x.planned_on ? `Planned ${day(x.planned_on)}` : "No date yet"}{x.report_no ? `, report ${x.report_no}` : ""}</small>{x.notes && <small>{x.notes}</small>}</span>
      <span className="record-end">{x.late && <span className="pill is-bad">Late</span>}<span className={`pill is-${RESULT[x.result][0]}`}>{RESULT[x.result][1]}</span>{data.canManage && <button type="button" className="btn" onClick={() => setOpen(x)}>{x.result === "pending" ? "Record result" : "Edit"}</button>}</span></li>)}</ul>}
    {open === "new" && <RecordForm title="Plan buyer inspection" onClose={() => setOpen(null)} fields={[{ name: "orderNumber", label: "Order number", required: true, maxLength: 100 }, ...who, { name: "notes", label: "Notes", type: "textarea", maxLength: 2000 }]} save={async (x) => { await sendJson("/api/buyer-inspections", "POST", x); await load(); }}/>}
    {v && <RecordForm title={`Buyer inspection, ${v.order_number}`} onClose={() => setOpen(null)} fields={[...who, { name: "result", label: "Result", type: "select", required: true, value: v.result, options: Object.entries(RESULT).map(([value, [, label]]) => ({ value, label })) }, { name: "inspectedOn", label: "Inspected on", type: "date", max: new Date().toLocaleDateString("en-CA"), value: v.inspected_on }, { name: "reportNo", label: "Report number", maxLength: 100, value: v.report_no }, { name: "notes", label: "Findings or notes", type: "textarea", maxLength: 2000, value: v.notes }]} save={async (x) => { await sendJson(`/api/buyer-inspections/${v.id}`, "PATCH", x); await load(); }}/>}
  </section>;
}
