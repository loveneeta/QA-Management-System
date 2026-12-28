"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, Pause, Plus } from "lucide-react";
import { Dialog } from "@/components/Dialog";
import { ProductPhoto } from "@/components/ProductPhoto";
import { hardwareChecks, hardwareKinds, stageLabels, stageTopics } from "@/lib/manufacturing";
import type { Gate, LineProcess } from "@/lib/qc/line-process";
import { RoutingFields, emptyRouting } from "./RoutingFields";
import { findProducts } from "@/lib/pickers";
import { RecordForm, sendJson } from "@/components/RecordForm";
import { SearchSelect } from "./SearchSelect";

type Containment = { disposition: string; quantity: number; location: string };
type Plan = { id: string; order_item_id: string; product_id: string; product_name: string; sku: string; order_number: string; sourcing: string; entry_stage: string; supplier_name: string | null;
  steps: string[]; assigned_to: string | null; assigned_name: string | null; assigned_stages: string[]; process?: LineProcess };
type Outcome = { id: string; outcome: string; notes: string; recorded_by?: string; root_cause: string | null; correction: string | null; verification: string | null; recorded_at: string; nonconformance?: Containment | null };
type StepEvent = Outcome & { plan_id: string; step_index: number; inspection_id?: string | null; checklist?: { reference: string; items: { topic: string; result: string }[] } };
type Lot = { id: string; plan_id: string; kind: string; item_name: string; supplier_name: string; batch: string; quantity: number; specification: string; expiry_date: string | null };
type LotCheck = Outcome & { hardware_id: string };
type Template = { id: string; product_id: string; stage: string; version: number; reference: string; topics: string[] };
type Unrouted = { id: string; product_id: string; order_number: string; sku: string; product_name: string };
type Data = { plans: Plan[]; events: StepEvent[]; hardware: Lot[]; checks: LotCheck[]; unrouted: Unrouted[]; hasMoreUnrouted: boolean; hasMore: boolean; templates: Template[]; next: Record<string, number>;
  finals: { id: string; order_item_id: string; inspection_number: string }[]; users: { id: string; full_name: string }[];
  permissions: { manage: boolean; manageRoutes: boolean; approve: boolean; record: boolean; recordAll: boolean; claim: boolean; manageTemplates: boolean; manageSuppliers: boolean; userId: string } };
type Supplier = { id: string; name: string; contact: string | null };
type Tab = "work" | "suppliers" | "setup";
type Save = (payload: unknown, done?: string) => Promise<boolean>;

const NAMES: Record<string, string> = { in_house: "Made in house", outsource: "Made by supplier", raw_material: "from raw material", component: "from components", assembly: "from assembly", supplier: "",
  hinge: "Hinge", screw: "Screw", adhesive: "Adhesive", sealant: "Sealant", slide: "Drawer slide", handle: "Handle", connector: "Connector", other: "Other", red_bin: "Red bin", quarantine: "Quarantine", rework: "Rework", reject: "Reject" };
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const text = (fd: FormData, key: string) => String(fd.get(key) || "").trim() || undefined;
const containment = (fd: FormData) => (fd.get("disposition") ? { disposition: fd.get("disposition"), quantity: Number(fd.get("affectedQuantity")), location: fd.get("location") } : undefined);
const correction = (fd: FormData) => ({ rootCause: text(fd, "rootCause"), correction: text(fd, "correction"), verification: text(fd, "verification") });

const FailureFields = () => <fieldset className="checks"><legend>Keep the bad pieces apart</legend><div className="form-grid">
  <label className="field">Where do they go?<select name="disposition" required><option value="">Choose</option>{["red_bin", "quarantine", "rework", "reject"].map((v) => <option key={v} value={v}>{NAMES[v]}</option>)}</select></label>
  <label className="field">How many pieces?<input name="affectedQuantity" type="number" required min={1}/></label>
  <label className="field is-wide">Location or tag<input name="location" required placeholder="Bin 4, near assembly"/></label></div></fieldset>;
const CorrectionFields = () => <fieldset className="checks"><legend>This step failed before</legend>
  <label className="field">What caused it?<textarea name="rootCause" rows={2} required/></label><label className="field">What was corrected?<textarea name="correction" rows={2} required/></label>
  <label className="field">How do you know it works now?<textarea name="verification" rows={2} required/></label></fieldset>;

function Record({ title, row }: { title: string; row: Outcome & Partial<StepEvent> }) {
  return <li className={`log is-${row.outcome}`}><strong>{title}: {row.outcome === "na" ? "not needed" : row.outcome === "pass" ? "passed" : "failed"}</strong><small>{new Date(row.recorded_at).toLocaleString()}</small><p>{row.notes}</p>
    {row.inspection_id && <p><Link href={`/qc/inspection/${row.inspection_id}`}>Open inspection</Link></p>}
    {row.nonconformance && <p>{NAMES[row.nonconformance.disposition]}: {row.nonconformance.quantity} pieces, {row.nonconformance.location}</p>}
    {row.root_cause && <p>Cause: {row.root_cause}. Correction: {row.correction}. Verified: {row.verification}</p>}
    {!!row.checklist?.items?.length && <details><summary>Checklist ({row.checklist.reference})</summary><ul>{row.checklist.items.map((i, n) => <li key={n}>{i.topic}: {i.result === "na" ? "N/A" : i.result}</li>)}</ul></details>}</li>;
}

/** Inline and midline steps close on the inspection result, so there is nothing to fill in here. */
function GateStep({ stage, plan, gate, index, busy, save }: { stage: "inline" | "midline"; plan: Plan; gate: Gate; index: number; busy: boolean; save: Save }) {
  const p = plan.process!, name = stage === "inline" ? "Inline" : "Midline", board = stage === "inline" ? "/qc/inline" : "/workspace/midline_qc";
  const passed = gate.status === "passed" && !gate.drawingChanged;
  return <div className="space-y-3"><p>{passed ? `${gate.inspectionNumber} passed. Close this step to move the line on.` : gate.status === "not_started" ? (p.blocked[stage] || `Start ${name} QC for this line.`) : (stage === "inline" ? p.blocked.midline : p.blocked.final) || `${name} QC is not finished.`}</p>
    <div className="actions">{passed ? <button type="button" className="btn is-primary" disabled={busy} onClick={() => void save({ action: "step", planId: plan.id, stepIndex: index, outcome: "pass", reference: gate.inspectionNumber, notes: `${name} inspection ${gate.inspectionNumber} approved`,
      checkResults: (stageTopics[stage] || []).map(() => "pass") }, `${name} step closed.`)}>Close {name.toLowerCase()} step</button> : null}
      <Link className={passed ? "btn" : "btn is-primary"} href={gate.inspectionId && !passed && gate.status !== "repeat" ? `/qc/inspection/${gate.openReinspectionId || gate.inspectionId}` : gate.inspectionId && passed ? `/qc/inspection/${gate.inspectionId}` : board}>{gate.inspectionId && gate.status !== "repeat" && !gate.drawingChanged ? "Open inspection" : `Go to ${name} QC`}</Link></div></div>;
}

function StepForm({ plan, step, index, template, failed, finals, busy, save }: { plan: Plan; step: string; index: number; template?: Template; failed: boolean; finals: Data["finals"]; busy: boolean; save: Save }) {
  const topics = step === "hardware" ? [] : template?.topics || stageTopics[step] || [];
  const [results, setResults] = useState<string[]>(topics.map(() => ""));
  const outcome = results.includes("fail") ? "fail" : "pass", complete = results.every(Boolean) && results.some((r) => r !== "na");
  const mine = finals.filter((f) => f.order_item_id === plan.order_item_id);
  if (step === "final" && !mine.length) return <div className="space-y-3"><p>This step closes by itself when Final QC is approved.</p><Link className="btn is-primary" href="/workspace/final_qc">Go to Final QC</Link></div>;
  return <form className="space-y-4" onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const fd = new FormData(e.currentTarget);
    void save({ action: "step", planId: plan.id, stepIndex: index, outcome, notes: fd.get("notes"), reference: fd.get("reference"), checkResults: results, templateId: template?.id, inspectionId: text(fd, "inspectionId"), nonconformance: containment(fd), ...correction(fd) },
      outcome === "pass" ? "Step passed." : "Failure recorded. The line is on hold."); }}>
    <ul className="check-list">{topics.map((topic, i) => <li key={topic + i} className={results[i] ? `is-${results[i]}` : undefined}><div className="check-name"><strong>{topic}</strong></div>
      <div className="results" role="group" aria-label={`Result for ${topic}`}>{(["pass", "fail", "na"] as const).map((r) => <button key={r} type="button" className={`is-${r}`} aria-pressed={results[i] === r} onClick={() => setResults((all) => all.map((v, n) => (n === i ? r : v)))}>{r === "na" ? "N/A" : r === "pass" ? "Pass" : "Fail"}</button>)}</div></li>)}</ul>
    {step === "final" && <label className="field">Approved Final QC<select name="inspectionId" required defaultValue={mine[0]?.id}>{mine.map((f) => <option key={f.id} value={f.id}>{f.inspection_number}</option>)}</select></label>}
    <div className="form-grid"><label className="field is-wide">Drawing or specification used<input name="reference" required defaultValue={template?.reference || ""}/></label>
      <label className="field is-wide">Notes<textarea name="notes" rows={2} required placeholder="What you saw. Explain anything marked N/A."/></label></div>
    {outcome === "fail" && <FailureFields/>}{failed && outcome === "pass" && complete && <CorrectionFields/>}
    <button className={outcome === "fail" ? "btn is-danger" : "btn is-primary"} disabled={busy || !complete}>{busy ? "Saving…" : !complete ? "Mark every check first" : outcome === "fail" ? "Record failure and hold the line" : "Pass this step"}</button></form>;
}

function HardwareStep({ plan, index, open, lots, checks, suppliers, canRecord, canAdd, failed, busy, save }: { plan: Plan; index: number; open: boolean; lots: Lot[]; checks: LotCheck[]; suppliers: Supplier[]; canRecord: boolean; canAdd: boolean; failed: boolean; busy: boolean; save: Save }) {
  const [adding, setAdding] = useState(false);
  const [checking, setChecking] = useState<Lot | null>(null);
  const [editing, setEditing] = useState<Lot | null>(null);
  const [ticks, setTicks] = useState<boolean[]>([]);
  const [supplier, setSupplier] = useState("");
  const last = (lot: Lot) => checks.filter((c) => c.hardware_id === lot.id).at(-1);
  const ready = lots.length > 0 && lots.every((l) => last(l)?.outcome === "pass"), good = ticks.length > 0 && ticks.every(Boolean);
  const close = (outcome: "pass" | "na") => (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const fd = new FormData(e.currentTarget);
    void save({ action: "step", planId: plan.id, stepIndex: index, outcome, reference: "Hardware lots", notes: outcome === "na" ? fd.get("notes") : `${lots.length} hardware ${lots.length === 1 ? "lot" : "lots"} accepted`, checkResults: [], ...correction(fd) }, "Hardware step closed."); };
  return <div className="space-y-4">
    {!lots.length && <p>No hardware registered. Add each lot of hinges, screws, glue and fittings used on this line.</p>}
    <ul className="record-list">{lots.map((l) => { const c = last(l); return <li key={l.id} className="record-row"><span><strong>{l.item_name}</strong><small>{NAMES[l.kind]} · {l.supplier_name} · Batch {l.batch} · {l.quantity}{l.expiry_date ? ` · Expires ${l.expiry_date.slice(0, 10)}` : ""}</small><small>{l.specification}</small></span>
      <span className="record-end"><span className={`pill is-${c?.outcome === "pass" ? "ok" : c ? "bad" : "warn"}`}>{c?.outcome === "pass" ? "Accepted" : c ? "Failed" : "To check"}</span>
        {open && !c && (canRecord || canAdd) && <><button type="button" className="btn" onClick={() => { setSupplier(suppliers.find((s) => s.name === l.supplier_name)?.id || ""); setEditing(l); setAdding(true); }}>Edit</button><button type="button" className="btn" disabled={busy} onClick={() => { if (window.confirm(`Remove ${l.item_name}?`)) void save({ action: "hardware_remove", planId: plan.id, hardwareId: l.id }, "Hardware lot removed."); }}>Remove</button></>}
        {open && canRecord && c?.outcome !== "pass" && <button type="button" className="btn" onClick={() => { setChecking(l); setTicks(hardwareChecks(l.kind).map(() => false)); }}>Check</button>}</span></li>; })}</ul>
    {open && <div className="actions">{(canRecord || canAdd) && <button type="button" className={lots.length ? "btn" : "btn is-primary"} onClick={() => { setEditing(null); setSupplier(""); setAdding(true); }}><Plus size={16}/>Add hardware lot</button>}</div>}
    {open && canRecord && ready && <form className="space-y-3" onSubmit={close("pass")}>{failed && <CorrectionFields/>}<button className="btn is-primary" disabled={busy}><Check size={16}/>All hardware accepted, close step</button></form>}
    {open && canRecord && !lots.length && <details><summary>This line uses no hardware</summary><form className="mt-3 space-y-3" onSubmit={close("na")}><label className="field">Reason<input name="notes" required/></label><button className="btn" disabled={busy}>Skip hardware</button></form></details>}
    {adding && <Dialog title={editing ? "Edit hardware lot" : "Add hardware lot"} onClose={() => setAdding(false)}><form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); const fd = new FormData(e.currentTarget);
      if (await save({ action: "hardware", planId: plan.id, hardwareId: editing?.id, kind: fd.get("kind"), itemName: fd.get("itemName"), supplierId: supplier, batch: fd.get("batch"), quantity: Number(fd.get("quantity")), specification: fd.get("specification"), expiryDate: text(fd, "expiryDate") }, editing ? "Hardware lot saved." : "Hardware lot added.")) { setAdding(false); setSupplier(""); } }}>
      <div className="form-grid"><label className="field">Type<select name="kind" defaultValue={editing?.kind}>{hardwareKinds.map((k) => <option key={k} value={k}>{NAMES[k]}</option>)}</select></label><label className="field">Item or grade<input name="itemName" required defaultValue={editing?.item_name}/></label>
        <label className="field">Batch or lot<input name="batch" required defaultValue={editing?.batch}/></label><label className="field">Quantity<input name="quantity" type="number" required min={1} defaultValue={editing?.quantity}/></label></div>
      <SearchSelect label="Supplier" required value={supplier} onChange={setSupplier} options={suppliers.map((s) => ({ value: s.id, label: s.name }))}/>{!suppliers.length && <p className="hint">Add a supplier in the Suppliers tab first.</p>}
      <label className="field">Specification<textarea name="specification" rows={2} required defaultValue={editing?.specification}/></label><label className="field">Expiry date (glue and sealant)<input name="expiryDate" type="date" defaultValue={editing?.expiry_date?.slice(0, 10) || ""}/></label>
      <div className="actions"><button className="btn is-primary" disabled={busy || !supplier}>{editing ? "Save lot" : "Add lot"}</button><button type="button" className="btn" onClick={() => setAdding(false)}>Cancel</button></div></form></Dialog>}
    {checking && <Dialog title={`Check ${checking.item_name}`} onClose={() => setChecking(null)}><form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); const fd = new FormData(e.currentTarget);
      if (await save({ action: "hardware_check", planId: plan.id, hardwareId: checking.id, outcome: good ? "pass" : "fail", checks: ticks, notes: fd.get("notes"), nonconformance: containment(fd), ...correction(fd) }, good ? "Lot accepted." : "Lot failed.")) setChecking(null); }}>
      <fieldset className="checks"><legend>Tick what meets the specification</legend>{hardwareChecks(checking.kind).map((c, i) => <label key={c}><input type="checkbox" checked={!!ticks[i]} onChange={(e) => setTicks((t) => t.map((v, n) => (n === i ? e.target.checked : v)))}/>{c}</label>)}</fieldset>
      <label className="field">Notes<textarea name="notes" rows={2} required/></label>{!good && <FailureFields/>}{good && last(checking)?.outcome === "fail" && <CorrectionFields/>}
      <div className="actions"><button className={good ? "btn is-primary" : "btn is-danger"} disabled={busy}>{good ? "Accept lot" : "Fail lot"}</button><button type="button" className="btn" onClick={() => setChecking(null)}>Cancel</button></div></form></Dialog>}
  </div>;
}

export function ManufacturingWorkspace() {
  const [data, setData] = useState<Data | null>(null);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [tab, setTab] = useState<Tab>("work");
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [routing, setRouting] = useState(emptyRouting);
  const [supplierOpen, setSupplierOpen] = useState<Supplier | null>(null);
  const [replanning, setReplanning] = useState(false);
  const [opened, setOpened] = useState<number | null>(null);
  const [history, setHistory] = useState<{ productId: string; data: Data } | null>(null);
  const [setup, setSetup] = useState({ product: "", stage: "raw_material" });
  const [setupTemplates, setSetupTemplates] = useState<Template[] | null>(null);

  const load = useCallback(async () => {
    const [r, s] = await Promise.all([fetch(`/api/manufacturing?${new URLSearchParams({ q: query })}`, { cache: "no-store" }), fetch("/api/manufacturing?catalog=suppliers", { cache: "no-store" })]);
    const d = await r.json(); if (!r.ok) throw new Error(d.error || "Manufacturing records could not be loaded.");
    setData(d); if (s.ok) setSuppliers((await s.json()).suppliers || []);
  }, [query]);
  useEffect(() => { load().catch((e) => setError(message(e))); }, [load]);
  useEffect(() => { const p = new URLSearchParams(window.location.search); if (p.get("view") === "suppliers") setTab("suppliers"); if (p.get("planId")) setSelected(p.get("planId")!); if (p.get("search")) { setSearch(p.get("search")!); setQuery(p.get("search")!); } }, []);
  useEffect(() => { const t = setTimeout(() => setQuery(search.trim()), 250); return () => clearTimeout(t); }, [search]);
  const loadTemplates = useCallback(async () => { if (!setup.product) return; const r = await fetch(`/api/manufacturing?${new URLSearchParams({ productId: setup.product })}`); const d = await r.json(); if (!r.ok) throw new Error(d.error); setSetupTemplates(d.templates || []); }, [setup.product]);
  useEffect(() => { setSetupTemplates(null); loadTemplates().catch((e) => setError(message(e))); }, [loadTemplates]);

  const save: Save = async (payload, done = "Saved.") => {
    setBusy(true); setError(""); setNotice("");
    try {
      const r = await fetch("/api/manufacturing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const d = await r.json(); if (!r.ok) throw new Error(d.error || "Not saved."); await load(); setOpened(null); setHistory(null); setNotice(done); return true;
    } catch (e) { setError(message(e)); return false; } finally { setBusy(false); }
  };
  async function more() {
    if (!data) return; setBusy(true);
    try { const r = await fetch(`/api/manufacturing?${new URLSearchParams({ q: query, offset: String(data.plans.length) })}`); const d: Data & { error?: string } = await r.json(); if (!r.ok) throw new Error(d.error);
      setData({ ...d, unrouted: data.unrouted, hasMoreUnrouted: data.hasMoreUnrouted, plans: [...data.plans, ...d.plans], events: [...data.events, ...d.events], hardware: [...data.hardware, ...d.hardware], checks: [...data.checks, ...d.checks], finals: [...data.finals, ...d.finals],
        templates: [...data.templates, ...d.templates.filter((t) => !data.templates.some((x) => x.id === t.id))], next: { ...data.next, ...d.next } }); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  async function showHistory(productId: string) { try { const r = await fetch(`/api/manufacturing?${new URLSearchParams({ productId })}`); const d = await r.json(); if (!r.ok) throw new Error(d.error); setHistory({ productId, data: d }); } catch (e) { setError(message(e)); } }

  const lines = useMemo(() => (data?.plans || []).map((plan) => { const next = data!.next[plan.id], events = data!.events.filter((e) => e.plan_id === plan.id), done = next >= plan.steps.length;
    const lotsFailed = plan.steps[next] === "hardware" && data!.hardware.some((h) => h.plan_id === plan.id && data!.checks.filter((c) => c.hardware_id === h.id).at(-1)?.outcome === "fail");
    const held = !done && (events.filter((e) => e.step_index === next).at(-1)?.outcome === "fail" || lotsFailed); return { plan, next, events, held, done }; }), [data]);
  if (!data) return <main>{error ? <div role="alert" className="alert is-error">{error} <button type="button" className="btn" onClick={() => { setError(""); load().catch((e) => setError(message(e))); }}>Try again</button></div> : <p role="status">Loading manufacturing…</p>}</main>;

  const perms = data.permissions;
  const pending = data.unrouted.find((u) => u.id === selected) || (!lines.length ? data.unrouted[0] : undefined);
  const line = pending ? undefined : lines.find((l) => l.plan.id === selected) || lines.find((l) => l.held) || lines.find((l) => !l.done) || lines[0];
  const first = lines.flatMap((l) => l.plan.steps.map((_, i) => l.events.find((e) => e.step_index === i)?.outcome).filter((o) => o && o !== "na"));
  const pick = (id: string) => { setSelected(id); setOpened(null); setNotice(""); setError(""); setHistory(null); setRouting(emptyRouting()); };
  const reason = line && (() => { const { plan, next, events } = line, step = plan.steps[next];
    if (!perms.record) return "An inspector or QA manager records this step.";
    if (!perms.recordAll && plan.assigned_to !== perms.userId && !plan.assigned_stages?.includes(step)) return plan.assigned_to ? `This line is assigned to ${plan.assigned_name}.` : "Claim this line to record checks.";
    if (["assembly_verify", "packing"].includes(step) && !perms.approve) return "A QA manager must record this step.";
    if (step === "assembly_verify" && events.filter((e) => plan.steps[e.step_index] === "assembly_fit" && e.outcome === "pass").at(-1)?.recorded_by === perms.userId) return "You checked the assembly fit, so another QA manager must verify it.";
    return ""; })();

  return <main className="space-y-4">
    <header className="page-head"><div><h1>Manufacturing QC</h1><p>Every order line follows its own route, from materials to packing. A step opens only when the one before it has passed.</p></div>{perms.manage && <Link className="btn" href="/orders"><Plus size={16}/>New order</Link>}</header>
    <nav className="tabs" aria-label="Manufacturing views">{([["work", "Order lines"], ["suppliers", "Suppliers"], ...(perms.manageTemplates ? [["setup", "Checklists"]] : [])] as [Tab, string][]).map(([id, t]) => <button key={id} type="button" aria-current={tab === id ? "page" : undefined} onClick={() => { setTab(id); setError(""); setNotice(""); }}>{t}</button>)}</nav>
    <div aria-live="polite">{error && <p role="alert" className="alert is-error">{error}</p>}{notice && <p role="status" className="alert is-ok">{notice}</p>}</div>

    {tab === "work" && <>
      <dl className="stats"><div><dt>In progress</dt><dd>{lines.filter((l) => !l.done).length}</dd></div><div className={lines.some((l) => l.held) ? "is-late" : undefined}><dt>On hold</dt><dd>{lines.filter((l) => l.held).length}</dd></div>
        <div><dt>Need a route</dt><dd>{data.unrouted.length}{data.hasMoreUnrouted ? "+" : ""}</dd></div><div><dt>Passed first time</dt><dd>{first.length ? `${Math.round((first.filter((o) => o === "pass").length / first.length) * 100)}%` : "No data"}</dd></div></dl>
      <div className="split">
        <aside aria-label="Order lines"><input type="search" className="search" aria-label="Search order lines" placeholder="Search order, product or supplier" value={search} onChange={(e) => setSearch(e.target.value)}/>
          {!lines.length && !data.unrouted.length && <p className="alert">{query ? "Nothing matches." : "No order lines yet."}</p>}
          <ul className="line-list">{lines.map(({ plan, next, held, done }) => <li key={plan.id}><button type="button" aria-current={line?.plan.id === plan.id ? "true" : undefined} onClick={() => pick(plan.id)}><ProductPhoto productId={plan.product_id} name="" decorative size="sm"/><strong>{plan.product_name}</strong><small>{plan.order_number} · {plan.sku}</small>
              <span className="progress" aria-hidden="true"><i style={{ width: `${(next / plan.steps.length) * 100}%` }}/></span><small className={held ? "is-late" : undefined}>{done ? "All steps passed" : `${held ? "On hold at" : "Next:"} ${stageLabels[plan.steps[next]]}`}</small></button></li>)}
            {data.unrouted.map((u) => <li key={u.id}><button type="button" aria-current={pending?.id === u.id ? "true" : undefined} onClick={() => pick(u.id)}><ProductPhoto productId={u.product_id} name="" decorative size="sm"/><strong>{u.product_name}</strong><small>{u.order_number} · {u.sku}</small><span className="pill is-warn">Needs a route</span></button></li>)}</ul>
          {data.hasMore && <button type="button" className="btn" disabled={busy} onClick={() => void more()}>Load more</button>}</aside>

        {pending ? <section className="panel space-y-4"><h2 className="panel-title">{pending.product_name}</h2><p>{pending.order_number} · {pending.sku}</p>
          {perms.manageRoutes ? <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); if (await save({ action: "plan", orderItemId: pending.id, routing }, "Route created.")) { setSelected(""); setRouting(emptyRouting()); } }}><p>Choose how this line is made. That decides which quality steps it follows.</p><RoutingFields value={routing} onChange={setRouting}/><button className="btn is-primary" disabled={busy}>Create route</button></form>
            : <p className="alert">A QA manager or order manager needs to set the route.</p>}</section>
        : line ? <section className="space-y-4" aria-label={`Route for ${line.plan.product_name}`}>
          <div className="panel"><div className="panel-head"><ProductPhoto productId={line.plan.product_id} name={line.plan.product_name} size="md"/><div className="flex-1"><h2 className="panel-title">{line.plan.product_name}</h2><p className="hint">{line.plan.order_number} · {line.plan.sku} · {NAMES[line.plan.sourcing]} {line.plan.supplier_name ? `(${line.plan.supplier_name})` : NAMES[line.plan.entry_stage]}</p>{perms.manageRoutes && line.next === 0 && !line.events.length && !data.hardware.some((h) => h.plan_id === line.plan.id) && <button type="button" className="link" onClick={() => { setRouting(emptyRouting()); setReplanning(true); }}>Change route</button>}</div>
            {perms.claim && !line.plan.assigned_to ? <button type="button" className="btn is-primary" disabled={busy} onClick={() => void save({ action: "claim", planId: line.plan.id }, "This line is now yours.")}>Claim line</button>
              : perms.approve ? <label className="field is-inline">Inspector<select value={line.plan.assigned_to || ""} disabled={busy} onChange={(e) => e.target.value && void save({ action: "assign", planId: line.plan.id, userId: e.target.value }, "Inspector assigned.")}><option value="">Unassigned</option>{data.users.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</select></label>
              : <p className="hint">Inspector: {line.plan.assigned_name || "unassigned"}</p>}</div></div>
          <ol className="route">{line.plan.steps.map((step, i) => { const { plan, next, events, held } = line, current = i === next, state = i < next ? "done" : current ? (held ? "held" : "current") : "waiting";
            const logs = events.filter((e) => e.step_index === i), lots = data.hardware.filter((h) => h.plan_id === plan.id), show = current || opened === i, gate = (step === "inline" || step === "midline") && plan.process ? plan.process[step] : null, canOpen = i < next || logs.length > 0;
            return <li key={step} className={`route-step is-${state}`} aria-current={current ? "step" : undefined}><span className="route-mark" aria-hidden="true">{state === "done" ? <Check size={15}/> : state === "held" ? <Pause size={14}/> : i + 1}</span>
              <div className="route-body"><div className="route-head"><h3>{stageLabels[step] || step}</h3><span className="route-state">{state === "done" ? (logs.at(-1)?.outcome === "na" ? "Not needed" : "Passed") : state === "held" ? "On hold" : state === "current" ? "Do this now" : "Waiting"}
                {canOpen && !current && <button type="button" className="link" aria-expanded={opened === i} onClick={() => setOpened(opened === i ? null : i)}>{opened === i ? "Hide" : "Details"}</button>}</span></div>
                {show && <div className="route-detail">
                  {current && reason && !(step === "hardware" && perms.manage) && <p className="alert">{reason}</p>}
                  {step === "hardware" ? <HardwareStep plan={plan} index={i} open={current} lots={lots} checks={data.checks} suppliers={suppliers} canRecord={!reason} canAdd={perms.manage} failed={logs.at(-1)?.outcome === "fail"} busy={busy} save={save}/>
                    : current && gate ? <GateStep stage={step as "inline"} plan={plan} gate={gate} index={i} busy={busy || !!reason} save={save}/>
                    : current && !reason && <StepForm key={plan.id + i + logs.length} plan={plan} step={step} index={i} template={data.templates.find((t) => t.product_id === plan.product_id && t.stage === step)} failed={logs.at(-1)?.outcome === "fail"} finals={data.finals} busy={busy} save={save}/>}
                  {!!logs.length && <ul className="logs">{logs.map((e) => <Record key={e.id} title={stageLabels[step]} row={e}/>)}</ul>}
                  {step === "hardware" && lots.map((l) => <ul key={l.id} className="logs">{data.checks.filter((c) => c.hardware_id === l.id).map((c) => <Record key={c.id} title={l.item_name} row={c}/>)}</ul>)}</div>}</div></li>; })}</ol>
          <details className="panel" onToggle={(e) => { if (e.currentTarget.open && history?.productId !== line.plan.product_id) void showHistory(line.plan.product_id); }}><summary>Earlier orders of this product</summary>
            {history?.productId !== line.plan.product_id ? <p className="hint mt-3">Loading…</p> : !history.data.plans.some((p) => p.id !== line.plan.id) ? <p className="hint mt-3">This is the first order.</p>
              : history.data.plans.filter((p) => p.id !== line.plan.id).map((p) => <div key={p.id} className="mt-3"><h3 className="font-semibold">{p.order_number}</h3><ul className="logs">{history.data.events.filter((e) => e.plan_id === p.id).map((e) => <Record key={e.id} title={stageLabels[p.steps[e.step_index]] || "Step"} row={e}/>)}</ul></div>)}</details>
        </section> : null}
      </div></>}

    {supplierOpen && <RecordForm title="Edit supplier" onClose={() => setSupplierOpen(null)} fields={[{ name: "name", label: "Name", required: true, minLength: 2, maxLength: 180, value: supplierOpen.name }, { name: "contact", label: "Contact", maxLength: 250, value: supplierOpen.contact }]}
      save={async (v) => { await sendJson("/api/manufacturing", "POST", { action: "supplier_edit", supplierId: supplierOpen.id, ...v }); await load(); setNotice("Supplier saved."); }}/>}
    {replanning && line && <Dialog title="Change route" onClose={() => setReplanning(false)}><form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); if (await save({ action: "replan", planId: line.plan.id, routing }, "Route changed.")) setReplanning(false); }}><RoutingFields value={routing} onChange={setRouting}/>{error && <p role="alert" className="alert is-error">{error}</p>}<div className="actions"><button className="btn is-primary" disabled={busy}>Save route</button><button type="button" className="btn" onClick={() => setReplanning(false)}>Cancel</button></div></form></Dialog>}
    {tab === "suppliers" && <div className="split is-even"><section className="space-y-3">{!suppliers.length ? <p className="alert">No suppliers yet.</p> : <ul className="record-list">{suppliers.map((s) => <li key={s.id} className="record-row"><span><strong>{s.name}</strong>{s.contact && <small>{s.contact}</small>}</span>{perms.manageSuppliers && <button type="button" className="btn" onClick={() => setSupplierOpen(s)}>Edit</button>}</li>)}</ul>}</section>
      {perms.manageSuppliers && <form className="panel space-y-4" onSubmit={async (e) => { e.preventDefault(); const form = e.currentTarget, fd = new FormData(form); if (await save({ action: "supplier", name: fd.get("name"), contact: text(fd, "contact") }, "Supplier added.")) form.reset(); }}><h2 className="panel-title">Add a supplier</h2>
        <label className="field">Name<input name="name" required minLength={2} maxLength={180}/></label><label className="field">Contact<input name="contact" maxLength={250}/></label><button className="btn is-primary" disabled={busy}>Add supplier</button></form>}</div>}

    {tab === "setup" && perms.manageTemplates && <section className="panel space-y-4"><h2 className="panel-title">Checklist for one product and step</h2><p className="hint">Saving creates a new version. Checks already recorded keep the version they used.</p>
      <div className="form-grid"><SearchSelect label="Product" required value={setup.product} onChange={(product) => setSetup({ ...setup, product })} load={findProducts}/>
        <label className="field">Step<select value={setup.stage} onChange={(e) => setSetup({ ...setup, stage: e.target.value })}>{Object.keys(stageTopics).filter((s) => !["inline", "midline"].includes(s)).map((s) => <option key={s} value={s}>{stageLabels[s]}</option>)}</select></label></div>
      <p className="hint">Inline and midline use the inspection checklists under <Link href="/qc/checklists">Checklists</Link>.</p>
      {setup.product && setupTemplates && (() => { const t = setupTemplates.find((x) => x.stage === setup.stage); return <form key={`${setup.product}${setup.stage}${t?.id}`} className="space-y-4" onSubmit={async (e) => { e.preventDefault(); const fd = new FormData(e.currentTarget);
        if (await save({ action: "template", productId: setup.product, stage: setup.stage, reference: fd.get("reference"), topics: String(fd.get("topics")).split("\n").map((s) => s.trim()).filter(Boolean) }, "New checklist version saved.")) await loadTemplates(); }}>
        <label className="field">Approved drawing or specification<input name="reference" required defaultValue={t?.reference || ""}/></label><label className="field">Checks, one per line<textarea name="topics" rows={6} required defaultValue={(t?.topics || stageTopics[setup.stage] || []).join("\n")}/></label>
        <button className="btn is-primary" disabled={busy}>Save as version {(t?.version || 0) + 1}</button></form>; })()}</section>}
  </main>;
}
