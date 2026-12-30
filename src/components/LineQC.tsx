"use client";

import { rememberFloor, usualFloor } from "@/lib/setup/floors";
import { InspectorPicker } from "@/components/InspectorPicker";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { useSettled } from "@/lib/use-settled";
import { Board, type BoardColumn } from "@/components/Board";
import { Dialog } from "@/components/Dialog";
import { ProductPhoto } from "@/components/ProductPhoto";
import { SearchSelect } from "@/components/SearchSelect";
import { openRecord } from "@/lib/use-open-new";
import { hasPermission } from "@/lib/auth/roles";
import { FIRST_PIECES, isInlineRepeat, midlineSample, piecesMade, type GateStage, type LineProcess, type SamplingRule } from "@/lib/qc/line-process";

type Line = { id: string; product_id: string; order_id: string; order_number: string; sku: string; product_name: string; ordered_quantity: number; made?: number | null; batch_number: string | null;
  priority: string | null; target_dispatch_date: string | null; drawing_number: string | null; drawing_version: string | null; process: LineProcess };
type Floor = { id: string; name: string; departments?: { id: string; name: string }[] };
type Rule = SamplingRule & { id: string; name: string; is_default: boolean; description: string | null };
type Step = { id: string; step_number: number; step_name: string; process_type: string; grit_or_material: string | null; cure_time_hours: number | string | null; inspection_criteria: string; is_mandatory: boolean };
type Row = { id: string; product_id: string; stage: string; inspection_number: string; status: string; order_number: string; product_name: string; sku: string; inspected_quantity: number;
  accepted_quantity: number; rework_quantity: number; rejected_quantity: number; production_progress_pct: number | null; inspector_name: string | null; created_at: string };
type User = { roleId: string; isSuperAdmin?: boolean } | null;
type Tab = "board" | "records" | "sampling" | "polishing";
type ColumnId = "waiting" | "ready" | "inspecting" | "decision" | "repair" | "cleared";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const words = (s: string) => s.replaceAll("_", " ");
const COPY = {
  inline: { title: "Inline QC", lead: `Check the first ${FIRST_PIECES} pieces before the rest of the order is made. Production stays on hold until all of them are good.`, cleared: "Cleared to produce", start: "Start inline" },
  midline: { title: "Midline QC", lead: "Sample pieces while production is running. It opens once inline is cleared, and must pass before Final QC.", cleared: "Passed", start: "Start midline" },
} as const;
const OTHER_STAGES = [["raw_material", "Raw material"], ["component", "Component"], ["white_goods", "White goods"]] as const;
const STAGE_LABEL: Record<string, string> = { inline: "Inline", midline: "Midline", raw_material: "Raw material", component: "Component", white_goods: "White goods" };

async function api<T>(url: string, body?: unknown, method = body ? "POST" : "GET"): Promise<T> {
  const response = await fetch(url, { method, cache: "no-store", ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "The request could not be completed.");
  return data as T;
}

/** Where a line sits on the board, and whether it needs this check at all. */
function columnOf(line: LineProcess, stage: GateStage): ColumnId | null {
  const gate = line[stage];
  switch (gate.status) {
    case "not_required": return null;
    case "inspecting": return "inspecting";
    case "awaiting_decision": return "decision";
    case "rework": return "repair";
    case "passed": if (!gate.drawingChanged) return "cleared";
  }
  return line.blocked[stage] ? "waiting" : "ready";
}

function StartCheck({ line, stage, rules, floors, canAssign, onAssigned, onClose }: { line: Line; stage: GateStage; rules: Rule[]; floors: Floor[]; canAssign: boolean; onAssigned: (number: string) => void; onClose: () => void }) {
  const [inspector, setInspector] = useState("");
  const router = useRouter();
  const p = line.process, repeat = stage === "inline" && isInlineRepeat(p);
  const [floor, setFloor] = useState(() => usualFloor(floors));
  const least = p.midline.progressPct ?? 1;
  const [progress, setProgress] = useState(Math.max(least, 40));
  const [ruleId, setRuleId] = useState(rules.find((r) => r.is_default)?.id || rules[0]?.id || "manual");
  const [manual, setManual] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const logged = line.made ?? null, made = logged === null ? piecesMade(line.ordered_quantity, progress) : Math.min(line.ordered_quantity, logged), rule = rules.find((r) => r.id === ruleId) || null;
  const byHand = !rule || rule.rule_type === "manual";
  const sample = stage === "inline" ? Math.min(FIRST_PIECES, line.ordered_quantity) : midlineSample(rule, made, manual);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const v = new FormData(event.currentTarget), text = (k: string) => String(v.get(k) || "").trim() || undefined;
    setBusy(true); setError("");
    try {
      const { inspection } = await api<{ inspection: { id: string; inspection_number: string } }>("/api/qc/inspections", { stage, inspectorId: inspector || undefined, orderId: line.order_id, orderItemId: line.id, floorId: floor || undefined, departmentId: text("departmentId"), notes: text("notes"),
        ...(stage === "inline" ? { repeatReason: text("repeatReason") } : { productionProgressPct: progress, samplingRuleId: rule?.id, samplingRuleType: rule?.rule_type || "manual", samplingReason: text("samplingReason"), inspectedQuantity: sample }) });
      rememberFloor(floor);
      if (inspector) { onAssigned(inspection.inspection_number); return; }
      router.push(`/qc/inspection/${inspection.id}`);
    } catch (e) { setError(message(e)); setBusy(false); }
  }
  return <Dialog title={`${COPY[stage].start}: ${line.product_name}`} onClose={onClose}><form className="space-y-4" onSubmit={(e) => void submit(e)}>
    <div className="with-photo"><ProductPhoto productId={line.product_id} name={line.product_name} size="md"/><dl className="facts"><div><dt>Order</dt><dd>{line.order_number}{line.batch_number ? `, ${line.batch_number}` : ""}</dd></div><div><dt>Quantity</dt><dd>{line.ordered_quantity}</dd></div>
      <div><dt>Drawing</dt><dd>{line.drawing_number ? `${line.drawing_number} ${line.drawing_version}` : "None uploaded"}</dd></div>
      <div><dt>Pieces to check</dt><dd><strong>{sample}</strong>{stage === "inline" ? " (the first pieces off the line)" : ` of about ${made} made`}</dd></div></dl></div>
    {!line.drawing_number && <p className="alert is-warn">Without a drawing, dimensions can only be checked against the product catalogue.</p>}
    {repeat && <><p className="alert is-warn">{p.inline.inspectionNumber} already cleared this line. Repeating it puts production back on hold until the new check is approved.</p>
      <label className="field">Why repeat it?<input name="repeatReason" required minLength={3} maxLength={1000} placeholder="New cutter fitted, material changed"/></label></>}
    {stage === "midline" && <>
      {logged !== null ? <p>{logged.toLocaleString("en-IN")} pieces made so far, from <Link className="link" href="/production">Daily production</Link>.</p> : <label className="field">How much of the order has been made? <strong>{progress}%, about {made} pieces</strong>
        <input type="range" min={least} max={100} value={progress} onChange={(e) => setProgress(Number(e.target.value))}/></label>}
      <label className="field">Sampling<select value={ruleId} onChange={(e) => setRuleId(e.target.value)}>{rules.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}<option value="manual">Choose the number myself</option></select></label>
      {byHand && <div className="form-grid"><label className="field">Pieces to check<input type="number" min={1} max={made} required value={manual} onChange={(e) => setManual(Number(e.target.value))}/></label>
        <label className="field">Reason<input name="samplingReason" required minLength={2} maxLength={500}/></label></div>}
      {p.findings.length > 0 && <div className="alert"><strong>Inline findings to check again</strong><ul className="list-disc pl-5">{p.findings.map((f) => <li key={f.defect_code}>{f.description}</li>)}</ul></div>}
    </>}
    <div className="form-grid"><label className="field">Floor<select value={floor} required={floors.length > 0} onChange={(e) => setFloor(e.target.value)}><option value="">{floors.length ? "Choose the floor" : "No floors added yet"}</option>{floors.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
      <label className="field">Department<select name="departmentId" key={floor}><option value="">Not specified</option>{floors.find((f) => f.id === floor)?.departments?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label></div>
    <InspectorPicker show={canAssign} value={inspector} onChange={setInspector}/>
    <label className="field">Notes (optional)<textarea name="notes" rows={2} maxLength={2000}/></label>
    {error && <p role="alert" className="alert is-error">{error}</p>}
    <div className="actions"><button className="btn is-primary" disabled={busy || sample < 1 || (stage === "midline" && sample > made)}>{busy ? "Saving…" : inspector ? "Assign" : `Start checking ${sample} ${sample === 1 ? "piece" : "pieces"}`}</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
  </form></Dialog>;
}

function LineCard({ line, stage, column, canStart, canAsk, onAsk, canApprove, openable, canContinue, onStart }: { line: Line; stage: GateStage; column: ColumnId; canStart: boolean; canAsk: boolean; onAsk: () => void; canApprove: boolean; openable: Set<string>; canContinue: (id: string) => boolean; onStart: () => void }) {
  const p = line.process, gate = p[stage], target = gate.openReinspectionId || gate.inspectionId || "", open = `/qc/inspection/${target}`, visible = openable.has(target);
  const again = gate.status === "repeat" ? `${gate.inspectionNumber} did not pass. Check new pieces after correcting the process.` : gate.drawingChanged ? `The drawing changed to ${line.drawing_version} after ${gate.inspectionNumber}.` : "";
  const late = !!line.target_dispatch_date && line.target_dispatch_date < new Date().toLocaleDateString("en-CA");
  let action: ReactNode = null;
  if (column === "ready") action = canStart ? <button type="button" className="is-primary" onClick={onStart}>{gate.inspectionId ? `Repeat ${stage}` : COPY[stage].start}</button> : canAsk ? <button type="button" onClick={onAsk}>Ask for an inspector</button> : <small>Ready for an inspector</small>;
  else if (column === "waiting") action = p.materialsWaiting.length ? <Link href={`/manufacturing?${new URLSearchParams({ search: line.order_number })}`}>Open manufacturing</Link> : stage === "midline" ? <Link href="/qc/inline">Go to Inline QC</Link> : null;
  else if (column === "inspecting") action = visible ? <Link className="btn" href={open}>{canContinue(target) ? "Continue" : "View"}</Link> : <small>With another inspector</small>;
  else if (column === "decision") action = visible ? <Link className="btn" href={open}>{canApprove ? "Review and sign" : "View"}</Link> : <small>Waiting for the QA manager</small>;
  else if (column === "repair") action = gate.openReinspectionId && visible ? <Link className="btn" href={open}>Open reinspection</Link> : <Link className="btn" href={`/workspace/rework?reworkId=${gate.openRework[0]?.id}`}>Open rework</Link>;
  return <>
    <button type="button" className="card-head" onClick={() => openRecord("product", line.product_id)} aria-label={`Quick view of ${line.product_name}`}><ProductPhoto productId={line.product_id} name="" decorative size="md"/><strong>{line.product_name}</strong></button>
    <p>{line.order_number}{line.batch_number ? `, ${line.batch_number}` : ""}<br/>{line.sku} · {line.ordered_quantity.toLocaleString("en-IN")} pcs</p>
    {line.batch_number && <p>Batch {line.batch_number}</p>}
    {line.target_dispatch_date && column !== "cleared" && <p className={late ? "is-late" : undefined}>Dispatch {new Date(`${line.target_dispatch_date}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</p>}
    {column === "waiting" && <p className="board-reason">{p.blocked[stage]}</p>}
    {column === "ready" && again && <p className="board-reason is-late">{again}</p>}
    {column === "ready" && !line.drawing_number && <p className="board-reason">No drawing uploaded</p>}
    {["inspecting", "decision"].includes(column) && <p>{gate.inspectionNumber}{gate.progressPct !== null ? ` · ${gate.progressPct}% produced` : ""}</p>}
    {column === "repair" && <p>{gate.openRework.map((r) => `${r.number}: ${words(r.status)}`).join(", ")}</p>}
    {column === "cleared" && <p>{gate.inspectionId && openable.has(gate.inspectionId) ? <Link href={`/qc/inspection/${gate.inspectionId}/report`}>{gate.inspectionNumber} report</Link> : gate.inspectionNumber}{gate.progressPct !== null ? ` at ${gate.progressPct}% produced` : ""}</p>}
    {action}
    {column === "cleared" && canStart && !p.blocked[stage] && <button type="button" onClick={onStart}>{stage === "inline" ? "Repeat inline" : "Check again"}</button>}
  </>;
}

function Records({ stage, lines, canStart }: { stage: GateStage; lines: Line[]; canStart: boolean }) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [filter, setFilter] = useState("all"), [find, setFind] = useState(""), settled = useSettled(find), [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [lineId, setLineId] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const stages = useMemo(() => (stage === "midline" ? ["midline"] : ["inline", ...OTHER_STAGES.map(([s]) => s as string)]), [stage]);
  useEffect(() => { let live = true; api<{ inspections: Row[]; hasMore?: boolean }>(`/api/qc/inspections?${new URLSearchParams({ stage: stage === "midline" ? "midline" : filter === "all" ? "inline,raw_material,component,white_goods" : filter, q: settled })}`).then((d) => { if (live) { setRows(d.inspections); setMore(!!d.hasMore); } }).catch((e) => live && setError(message(e))); return () => { live = false; }; }, [stage, filter, settled]);
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const v = new FormData(event.currentTarget), line = lines.find((l) => l.id === lineId); if (!line) return;
    setBusy(true); setFormError("");
    try { const { inspection } = await api<{ inspection: { id: string } }>("/api/qc/inspections", { stage: v.get("stage"), orderId: line.order_id, orderItemId: line.id, inspectedQuantity: Number(v.get("quantity")), notes: String(v.get("notes") || "") || undefined });
      router.push(`/qc/inspection/${inspection.id}`); } catch (e) { setFormError(message(e)); setBusy(false); }
  }
  const shown = rows?.filter((r) => filter === "all" || r.stage === filter) || [];
  return <section className="space-y-3">
    {stage === "inline" && <div className="toolbar"><label className="field is-inline">Show<select value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">All checks</option>{stages.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</select></label>
      {canStart && <button type="button" className="btn" onClick={() => setAdding(true)}><Plus size={16}/>Material or component check</button>}</div>}
    {error && <p role="alert" className="alert is-error">{error}</p>}
    {!rows && !error && <p role="status">Loading records…</p>}
    <div className="toolbar"><input className="search" type="search" aria-label="Search records" placeholder="Search inspection, order, product or lot" value={find} onChange={(e) => setFind(e.target.value)}/></div>
    {more && <p className="hint">Showing the newest 300. Search to find older ones.</p>}
    {rows && !shown.length && <p className="alert">{settled ? "Nothing matches your search." : "No inspections recorded yet."}</p>}
    {!!shown.length && <ul className="record-list">{shown.map((r) => <li key={r.id} className="record-row"><button type="button" className="row-main" onClick={() => openRecord("inspection", r.id)}><ProductPhoto productId={r.product_id} name="" decorative size="sm"/><span><strong>{r.product_name}</strong>
      <small>{r.inspection_number} · {STAGE_LABEL[r.stage]} · {r.order_number} · {new Date(r.created_at).toLocaleDateString()}{r.inspector_name ? ` · ${r.inspector_name}` : ""}</small></span></button>
      <span className="record-end">{!["draft", "assigned", "in_progress"].includes(r.status) && <small>{r.accepted_quantity} good, {r.rework_quantity} repair, {r.rejected_quantity} scrap</small>}<span className={`pill is-${r.status === "approved" ? "ok" : ["rejected", "rework_required"].includes(r.status) ? "bad" : r.status === "submitted" ? "warn" : "info"}`}>{words(r.status)}</span>
        {["draft", "assigned", "in_progress"].includes(r.status) ? <Link className="btn" href={`/qc/inspection/${r.id}`}>{canStart ? "Continue" : "View"}</Link> : <><Link className="btn" href={`/qc/inspection/${r.id}/report`}>Report</Link><a className="btn" href={`/api/qc/inspections/${r.id}/report?format=pdf`} target="_blank" rel="noreferrer" aria-label={`PDF report ${r.inspection_number}`}>PDF</a></>}</span></li>)}</ul>}
    {adding && <Dialog title="Material or component check" onClose={() => setAdding(false)}><form className="space-y-4" onSubmit={(e) => void add(e)}>
      <label className="field">What are you checking?<select name="stage">{OTHER_STAGES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
      <SearchSelect label="Order line" required value={lineId} onChange={setLineId} placeholder="Search order or product" options={lines.map((l) => ({ value: l.id, label: `${l.order_number} · ${l.product_name}`, keywords: l.sku }))}/>
      <label className="field">Pieces to check<input name="quantity" type="number" required min={1} max={lines.find((l) => l.id === lineId)?.ordered_quantity || 10000}/></label>
      <label className="field">Notes (optional)<textarea name="notes" rows={2} maxLength={2000}/></label>
      {formError && <p role="alert" className="alert is-error">{formError}</p>}
      <div className="actions"><button className="btn is-primary" disabled={busy || !lineId}>{busy ? "Starting…" : "Start check"}</button><button type="button" className="btn" onClick={() => setAdding(false)}>Cancel</button></div></form></Dialog>}
  </section>;
}

function describeRule(r: Rule) {
  return r.rule_type === "fixed_quantity" ? `${r.fixed_quantity} pieces` : r.rule_type === "percentage" ? `${Number(r.percentage)}% of pieces made` : r.rule_type === "batch" ? `${r.batch_sample_size} from the batch`
    : r.rule_type === "milestone" ? `${r.milestone_percentage}% of pieces made` : "Inspector chooses, with a reason";
}

/** Sampling rules and polishing steps share the same list, add and remove behaviour. */
function Settings({ kind, canManage, rules, onRules }: { kind: "sampling" | "polishing"; canManage: boolean; rules: Rule[]; onRules: () => Promise<void> }) {
  const [steps, setSteps] = useState<Step[]>([]);
  const [type, setType] = useState("percentage");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const rule = kind === "sampling" ? rules.find((r) => r.id === editing) : undefined, step = kind === "polishing" ? steps.find((r) => r.id === editing) : undefined;
  const open = (id: string | null) => { setError(""); setEditing(id); if (kind === "sampling") setType(rules.find((r) => r.id === id)?.rule_type || "percentage"); setAdding(true); };
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const url = kind === "sampling" ? "/api/qc/sampling-rules" : "/api/qc/polishing-sequences";
  const reload = useCallback(async () => { if (kind === "sampling") await onRules(); else setSteps((await api<{ steps: Step[] }>(url)).steps); }, [kind, onRules, url]);
  useEffect(() => { if (kind === "polishing") reload().catch((e) => setError(message(e))); }, [kind, reload]);
  async function run(work: () => Promise<unknown>) { setBusy(true); setError(""); try { await work(); await reload(); setAdding(false); setRemoving(null); } catch (e) { setError(message(e)); } finally { setBusy(false); } }
  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const v = new FormData(event.currentTarget), n = (k: string) => (v.get(k) ? Number(v.get(k)) : undefined), s = (k: string) => String(v.get(k) || "").trim() || undefined;
    void run(() => api(editing ? `${url}/${editing}` : url, kind === "sampling" ? { stage: "midline", name: s("name"), ruleType: type, isDefault: v.get("isDefault") === "on", description: s("description"),
      fixedQuantity: type === "fixed_quantity" ? n("size") : undefined, percentage: type === "percentage" ? n("size") : undefined, batchSampleSize: type === "batch" ? n("size") : undefined, milestonePercentage: type === "milestone" ? n("size") : undefined }
      : { stepNumber: n("stepNumber"), stepName: s("name"), processType: v.get("processType"), gritOrMaterial: s("grit"), cureTimeHours: n("cure") || 0, inspectionCriteria: s("criteria"), isMandatory: v.get("mandatory") === "on" }, editing ? "PATCH" : "POST"));
  }
  const rows = kind === "sampling" ? rules.map((r) => ({ id: r.id, name: r.name, detail: describeRule(r), note: r.description, tag: r.is_default ? "Default" : "" }))
    : steps.map((s) => ({ id: s.id, name: `${s.step_number}. ${s.step_name}`, detail: [words(s.process_type), s.grit_or_material, Number(s.cure_time_hours) ? `${Number(s.cure_time_hours)} h to dry` : ""].filter(Boolean).join(" · "), note: s.inspection_criteria, tag: s.is_mandatory ? "" : "Optional" }));
  return <section className="space-y-3">
    <div className="toolbar"><p className="hint">{kind === "sampling" ? "How many of the pieces made so far are checked at midline." : "Steps in the polishing process. Each one is added to the midline checklist."}</p>
      {canManage && <button type="button" className="btn is-primary" onClick={() => open(null)}><Plus size={16}/>{kind === "sampling" ? "Add rule" : "Add step"}</button>}</div>
    {error && !adding && !removing && <p role="alert" className="alert is-error">{error}</p>}
    {!rows.length ? <p className="alert">{kind === "sampling" ? "No rules yet. Inspectors choose the number themselves and give a reason." : "No polishing steps yet."}</p>
      : <ul className="record-list">{rows.map((r) => <li key={r.id} className="record-row"><span><strong>{r.name}</strong><small>{r.detail}</small>{r.note && <small>{r.note}</small>}</span>
        <span className="record-end">{r.tag && <span className="pill is-info">{r.tag}</span>}{canManage && <button type="button" className="btn" onClick={() => open(r.id)}>Edit</button>}{canManage && <button type="button" className="icon-btn" aria-label={`Remove ${r.name}`} onClick={() => setRemoving(r)}><Trash2 size={16}/></button>}</span></li>)}</ul>}
    {removing && <Dialog title={`Remove ${removing.name}?`} onClose={() => setRemoving(null)}><p>Inspections already carried out keep their results.</p>{error && <p role="alert" className="alert is-error mt-3">{error}</p>}
      <div className="actions mt-4"><button type="button" className="btn is-danger" disabled={busy} onClick={() => void run(() => api(`${url}/${removing.id}`, undefined, "DELETE"))}>Remove</button><button type="button" className="btn" onClick={() => setRemoving(null)}>Keep it</button></div></Dialog>}
    {adding && <Dialog title={`${editing ? "Edit" : "Add"} ${kind === "sampling" ? "sampling rule" : "polishing step"}`} onClose={() => setAdding(false)}><form key={editing || "new"} className="space-y-4" onSubmit={add}>
      <label className="field">Name<input name="name" defaultValue={rule?.name || step?.step_name || ""} required maxLength={150} placeholder={kind === "sampling" ? "Standard midline sample" : "Sanding sealer"}/></label>
      {kind === "sampling" ? <><label className="field">Type<select value={type} onChange={(e) => setType(e.target.value)}><option value="percentage">Share of pieces made</option><option value="fixed_quantity">Fixed number</option><option value="batch">Number per batch</option><option value="milestone">Share at a milestone</option><option value="manual">Inspector chooses</option></select></label>
        {type !== "manual" && <label className="field">{["percentage", "milestone"].includes(type) ? "Percent" : "Pieces"}<input name="size" type="number" key={type} defaultValue={(type === rule?.rule_type && Number(rule.fixed_quantity || rule.percentage || rule.batch_sample_size || rule.milestone_percentage)) || ""} required min={1} max={["percentage", "milestone"].includes(type) ? 100 : 10000}/></label>}
        <label className="field">Description (optional)<input name="description" defaultValue={rule?.description || ""} maxLength={300}/></label><label className="check-row"><input type="checkbox" name="isDefault" defaultChecked={!!rule?.is_default}/>Use by default</label></>
        : <><div className="form-grid"><label className="field">Step number<input name="stepNumber" type="number" required min={1} defaultValue={step?.step_number || Math.max(0, ...steps.map((s) => s.step_number)) + 1}/></label>
          <label className="field">Process<select name="processType" defaultValue={step?.process_type || "sanding"}>{["sanding", "staining", "sealing", "coating", "polishing", "buffing"].map((p) => <option key={p}>{p}</option>)}</select></label>
          <label className="field">Grit or material<input name="grit" defaultValue={step?.grit_or_material || ""} maxLength={100}/></label><label className="field">Drying time (hours)<input name="cure" defaultValue={step ? Number(step.cure_time_hours) || "" : ""} type="number" min={0} step="any"/></label></div>
          <label className="field">What to check<input name="criteria" defaultValue={step?.inspection_criteria || ""} required maxLength={300} placeholder="Smooth, no runs or dust"/></label><label className="check-row"><input type="checkbox" name="mandatory" defaultChecked={step ? step.is_mandatory : true}/>Required step</label></>}
      {error && <p role="alert" className="alert is-error">{error}</p>}
      <div className="actions"><button className="btn is-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button><button type="button" className="btn" onClick={() => setAdding(false)}>Cancel</button></div></form></Dialog>}
  </section>;
}

export function LineQC({ stage, user, floors }: { stage: GateStage; user: User; floors: Floor[] }) {
  const [tab, setTab] = useState<Tab>("board");
  const [search, setSearch] = useState("");
  // A scanned label opens this board already searching for its lot.
  useEffect(() => { const q = new URLSearchParams(window.location.search).get("q"); if (q) setSearch(q); }, []);
  const [data, setData] = useState<{ lines: Line[]; hasMore: boolean; openable: string[]; mine: string[] } | null>(null);
  const [rules, setRules] = useState<Rule[]>([]);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState<Line | null>(null);
  const role = user?.roleId || "", can = (p: string) => !!user?.isSuperAdmin || hasPermission(role, p);
  const canStart = can("qc:create") || can("qc:create_assigned"), canApprove = can("qc:approve"), canAsk = !canStart && (can("production:log") || can("orders:manage"));
  const [notice, setNotice] = useState("");
  const ask = async (line: Line) => { setError(""); setNotice(""); try { await api("/api/qc/ask", { orderItemId: line.id, stage }); setNotice(`The QA managers were told that ${line.product_name}, ${line.order_number}, is ready.`); } catch (e) { setError(message(e)); } };
  const load = useCallback(async () => { setError(""); try { setData(await api(`/api/qc/lines?${new URLSearchParams({ q: search })}`)); } catch (e) { setError(message(e)); } }, [search]);
  const loadRules = useCallback(async () => { setRules((await api<{ rules: Rule[] }>("/api/qc/sampling-rules?stage=midline")).rules); }, []);
  useEffect(() => { const t = setTimeout(() => void load(), search ? 250 : 0); return () => clearTimeout(t); }, [load, search]);
  useEffect(() => { if (stage === "midline") loadRules().catch(() => {}); }, [stage, loadRules]);

  const copy = COPY[stage], openable = new Set(data?.openable), own = new Set(data?.mine);
  const canContinue = (id: string) => can("qc:update_all") || (can("qc:update_assigned") && own.has(id));
  const placed = (data?.lines || []).flatMap((line) => { const column = columnOf(line.process, stage); return column ? [{ line, column }] : []; });
  const columns: BoardColumn[] = ([["waiting", stage === "inline" ? "Waiting for materials" : "Waiting for inline", "Nothing is held up."], ["ready", "Ready to check", "Nothing is waiting for a check."], ["inspecting", "Being checked", "No checks in progress."],
    ["decision", "To sign", "Nothing to sign."], ["repair", "In repair", "No open repairs."], ["cleared", copy.cleared, "None yet."]] as const).map(([id, label, empty]) => {
    const mine = placed.filter((p) => p.column === id);
    return { id, label, empty, total: mine.length, tone: id === "cleared" ? "done" as const : id === "repair" ? "late" as const : undefined,
      cards: mine.map(({ line }) => ({ key: line.id, body: <LineCard line={line} stage={stage} column={id} canStart={canStart} canAsk={canAsk} onAsk={() => void ask(line)} canApprove={canApprove} openable={openable} canContinue={canContinue} onStart={() => setStarting(line)}/> })) };
  });
  const tabs: [Tab, string][] = [["board", "Board"], ["records", "Records and reports"], ...(stage === "midline" ? [["sampling", "Sampling rules"], ["polishing", "Polishing steps"]] as [Tab, string][] : [])];
  return <div className="space-y-4">
    <header className="page-head"><div><h1>{copy.title}</h1><p>{copy.lead}</p></div><button type="button" className="btn" onClick={() => void load()}><RefreshCw size={16}/>Refresh</button></header>
    <nav className="tabs" aria-label={`${copy.title} views`}>{tabs.map(([id, text]) => <button key={id} type="button" aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}>{text}</button>)}</nav>
    {error && <p role="alert" className="alert is-error">{error} <button type="button" className="btn" onClick={() => void load()}>Try again</button></p>}
    {notice && <p role="status" className="alert is-ok">{notice}</p>}
    {tab === "board" && <>
      <input type="search" className="search" aria-label="Search order lines" placeholder="Search order, product or SKU" value={search} onChange={(e) => setSearch(e.target.value)}/>
      {!data && !error && <p role="status">Loading order lines…</p>}
      {data && (!placed.length ? <p className="alert">{search ? "No order lines match." : <>No open order lines. <Link href="/orders">Go to production orders</Link></>}</p> : <Board label={`${copy.title} by status`} columns={columns}/>)}
      {data?.hasMore && <p className="hint">Only the 200 earliest dispatch dates are shown. Search to find others.</p>}
    </>}
    {tab === "records" && <Records stage={stage} lines={data?.lines || []} canStart={canStart}/>}
    {(tab === "sampling" || tab === "polishing") && <Settings key={tab} kind={tab} rules={rules} onRules={loadRules} canManage={can(tab === "sampling" ? "qc:manage_sampling" : "qc:manage_polishing")}/>}
    {starting && <StartCheck line={starting} stage={stage} rules={rules} floors={floors} canAssign={can("qc:create")} onAssigned={(number) => { setStarting(null); setNotice(`${number} is assigned. The inspector has been told.`); void load(); }} onClose={() => setStarting(null)}/>}
  </div>;
}
