"use client";

import { Dialog } from "@/components/Dialog";
import { InspectorPicker } from "@/components/InspectorPicker";
import { AREAS, type Mark } from "@/lib/qc/marks";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Camera, Check, ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import { CadViewer, type CadPin } from "@/components/CadViewer";
import { ProductPhoto } from "@/components/ProductPhoto";
import { saveProductPicture } from "@/components/ProductPhotoEditor";
import { CameraEvidenceModal } from "@/components/CameraEvidenceModal";
import { EvidenceViewerModal, type EvidenceItem } from "@/components/EvidenceViewerModal";
import { InspectionAmendments } from "@/components/InspectionAmendments";
import { SearchSelect } from "@/components/SearchSelect";
import { SignatureField } from "@/components/SignatureField";
import { StageBar } from "@/components/StageBar";
import { hasPermission } from "@/lib/auth/roles";
import type { LineProcess } from "@/lib/qc/line-process";
import { failedPiecesOf, judgeSample, LEVELS, type AcceptancePlan } from "@/lib/qc/acceptance";
import { isOutOfTolerance, summarizePieces, type PieceItem } from "@/lib/qc/pieces";
import { INSPECTION_STAGES, inspectionStage } from "@/lib/quality/case-stages";
import { useDefectTypes } from "@/lib/quality/useDefectTypes";

type Item = PieceItem & { unit: string | null; remarks: string | null };
type Defect = { key: string; id?: string; piece_number: number; defect_code: string; defect_category: string; severity: "minor" | "major" | "critical";
  description: string; action_recommended: "rework" | "scrap_reject" | "concession"; cad_x: number | null; cad_y: number | null };
type Inspection = { id: string; stage: string; inspection_number: string; status: string; is_reinspection: boolean; rework_order_id: string | null; notes: string | null;
  inspected_quantity: number; accepted_quantity: number; rework_quantity: number; rejected_quantity: number; production_progress_pct: number | null;
  packing_ahead?: boolean; order_number: string; ordered_quantity: number; batch_number: string | null; sku: string; product_id: string; product_name: string; floor_name: string | null;
  inspector_id: string; inspector_name: string | null; approved_by_name: string | null; approved_at: string | null;
  drawing_id: string | null; drawing_number: string | null; drawing_version: string | null; drawing_file_name: string | null; drawing_mime_type: string | null; drawing_is_current: boolean | null;
  quality_requirements: { acceptance?: AcceptancePlan; checklist?: { reference: string; version: number; items?: { name: string }[] } | null; photos?: { photo_code: string; label: string; required: boolean }[]; tests?: { required: boolean }[] } | null;
  process: LineProcess | null; construction_specs?: string | null; sales_order_number?: string | null };
type Me = { userId: string; roleId: string; fullName: string; tenantName: string | null };
type Decision = "approved" | "rework_required" | "rejected";

const STAGE_NAMES: Record<string, string> = { inline: "Inline QC", midline: "Midline QC", final: "Final QC", raw_material: "Raw material QC", component: "Component QC", white_goods: "White goods QC" };
const HOME: Record<string, string> = { midline: "/workspace/midline_qc", final: "/workspace/final_qc" };
const ACTIONS = { rework: "Repair", scrap_reject: "Scrap", concession: "Accept as is" } as const;
const words = (s: string) => s.replaceAll("_", " ");
const numeric = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const OUTCOME_LABEL = { pending: "Not finished", accepted: "Good", rework: "Repair", rejected: "Scrap" } as const;

export function InspectionWorkspace({ id }: { id: string }) {
  const defectTypes = useDefectTypes();
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [defects, setDefects] = useState<Defect[]>([]);
  const [evidence, setEvidence] = useState<EvidenceItem[]>([]);
  const [piece, setPiece] = useState(1);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState<Omit<Defect, "key" | "piece_number"> | null>(null);
  const [camera, setCamera] = useState<{ type: "inspection_photo" | "defect_photo"; defect?: Defect } | null>(null);
  const [viewing, setViewing] = useState<EvidenceItem | null>(null);
  const [decision, setDecision] = useState<Decision | "">("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState([false, false, false]);
  const [password, setPassword] = useState("");
  const [signError, setSignError] = useState("");
  const [moving, setMoving] = useState(false), [inspector, setInspector] = useState("");
  const [marks, setMarks] = useState<{ ready: boolean; marks: Mark[] }>({ ready: false, marks: [] }), [area, setArea] = useState<keyof typeof AREAS | "">("");
  const loadMarks = useCallback(async () => { const r = await fetch(`/api/qc/inspections/${id}/marks`, { cache: "no-store" }); if (r.ok) setMarks(await r.json()); }, [id]);
  useEffect(() => { loadMarks().catch(() => {}); }, [loadMarks]);

  const loadEvidence = useCallback(async () => {
    const r = await fetch(`/api/qc/evidence?inspectionId=${id}`, { cache: "no-store" });
    if (r.ok) setEvidence((await r.json()).evidence || []);
  }, [id]);
  const load = useCallback(async (signal?: AbortSignal) => {
    const [r, m] = await Promise.all([fetch(`/api/qc/inspections/${encodeURIComponent(id)}`, { signal, cache: "no-store" }), fetch("/api/auth/me", { signal })]);
    const data = await r.json(), user = await m.json();
    if (!r.ok) throw new Error(data.error || "This inspection could not be opened.");
    const { items: rows = [], defects: found = [], ...rest } = data.inspection;
    setInspection(rest); setMe(user.user || null);
    // Follow the order of the approved checklist; without one, measure first and look second.
    const listed: string[] = (rest.quality_requirements?.checklist?.items || []).map((i: { name: string }) => i.name);
    const rank = (i: { item_name: string; item_type: string }) => { const n = listed.indexOf(i.item_name); return n >= 0 ? n : listed.length + (i.item_type === "measurement" ? 0 : i.item_name.startsWith("Inline finding") ? 1 : 2); };
    rows.sort((a: Item & { item_type: string }, b: Item & { item_type: string }) => rank(a) - rank(b) || a.item_name.localeCompare(b.item_name, undefined, { numeric: true }));
    setItems(rows.map((i: Record<string, unknown>) => ({ ...i, reviewed: !!i.verified_at, measured_value: numeric(i.measured_value), nominal_value: numeric(i.nominal_value), tolerance_mm: numeric(i.tolerance_mm) })));
    setDefects(found.map((d: Defect) => ({ ...d, key: d.id!, cad_x: numeric(d.cad_x), cad_y: numeric(d.cad_y) })));
    setDirty(false);
  }, [id]);
  useEffect(() => {
    const c = new AbortController();
    load(c.signal).catch((e) => { if (!c.signal.aborted) setError(message(e)); });
    loadEvidence().catch(() => {});
    return () => c.abort();
  }, [load, loadEvidence]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const count = inspection?.inspected_quantity || 0;
  const summary = useMemo(() => summarizePieces(count, items, defects), [count, items, defects]);
  if (!inspection) return <main>{error ? <div role="alert" className="alert is-error">{error} <button type="button" className="btn" onClick={() => { setError(""); load().catch((e) => setError(message(e))); }}>Try again</button></div> : <p role="status">Opening inspection…</p>}</main>;

  const role = me?.roleId || "";
  const open = ["draft", "assigned", "in_progress"].includes(inspection.status);
  const editable = open && (hasPermission(role, "qc:update_all") || (hasPermission(role, "qc:update_assigned") && inspection.inspector_id === me?.userId));
  const reviewable = ["submitted", "under_review", "completed"].includes(inspection.status) && hasPermission(role, "qc:approve");
  const gated = ["inline", "midline"].includes(inspection.stage);
  const allGood = inspection.accepted_quantity === inspection.inspected_quantity;
  const failedSample = !inspection.is_reinspection && !!inspection.quality_requirements?.acceptance && !judgeSample(inspection.quality_requirements.acceptance, defects, failedPiecesOf(items)).passed;
  const chosen: Decision = decision || ((gated && !allGood) || failedSample ? "rework_required" : "approved");
  const mine = items.filter((i) => i.piece_number === piece), myDefects = defects.filter((d) => d.piece_number === piece);
  const outcome = summary.outcomes[piece - 1] || "pending";
  const pins: CadPin[] = myDefects.filter((d) => d.cad_x !== null && d.cad_y !== null).map((d) => ({ key: d.key, x: d.cad_x!, y: d.cad_y!, label: String(defects.indexOf(d) + 1), title: `${d.defect_code}: ${d.description}` }));
  if (draft && draft.cad_x !== null && draft.cad_y !== null) pins.push({ key: "draft", x: draft.cad_x, y: draft.cad_y, label: "?", title: "New defect", tone: "draft" });
  const myMarks = marks.marks.filter((m) => m.piece_number === piece);
  for (const m of myMarks) pins.push({ key: `mark-${m.id}`, x: m.x, y: m.y, label: "\u2713", title: `${AREAS[m.area]}: good`, tone: "good" });
  const plan = inspection.is_reinspection ? null : inspection.quality_requirements?.acceptance || null;
  const sample = plan && judgeSample(plan, defects, failedPiecesOf(items));
  const lotFailed = !!sample && !sample.passed;
  const missingPhotos = (inspection.quality_requirements?.photos || []).filter((p) => p.required && !evidence.some((e) => e.photo_category === p.photo_code));
  const bad = summary.rework + summary.rejected;
  const todo = [
    summary.pending && { text: `${summary.pending} of ${count} pieces are not finished`, go: summary.outcomes.indexOf("pending") + 1 },
    summary.undescribed.length && { text: `Say what is wrong with piece ${summary.undescribed.join(", ")}`, go: summary.undescribed[0] },
    !evidence.length && { text: "Take at least one inspection photo" },
    bad && !evidence.some((e) => e.evidence_type === "defect_photo") && { text: "Take a photo of a defect" },
    missingPhotos.length && evidence.length && { text: `Required photos: ${missingPhotos.map((p) => p.label).join(", ")}` },
  ].filter(Boolean) as { text: string; go?: number }[];

  const change = (itemId: string, patch: Partial<Item>) => { setDirty(true); setItems((all) => all.map((i) => (i.id === itemId ? { ...i, ...patch } : i))); };
  /** For lot samples: the inspector records the bad pieces, then confirms the remaining ones together. Measurements are never filled in. */
  function passOthers() {
    const waiting = new Set(items.filter((i) => !i.reviewed && i.item_type !== "measurement").map((i) => i.piece_number));
    if (!waiting.size || !window.confirm(`Mark every unfinished check on ${waiting.size} pieces as passed? Do this only after you have looked at each of them.`)) return;
    setDirty(true); setItems((all) => all.map((i) => (!i.reviewed && i.item_type !== "measurement" ? { ...i, result: "pass", reviewed: true } : i)));
  }
  function setResult(item: Item, result: Item["result"]) {
    change(item.id, { result, reviewed: true });
    if (result === "fail" && !myDefects.length && !draft) startDefect({ description: item.item_name });
  }
  function measure(item: Item, text: string) {
    const measured_value = text === "" ? null : Number(text);
    const out = isOutOfTolerance({ ...item, measured_value });
    change(item.id, { measured_value, reviewed: measured_value !== null, result: out ? "fail" : "pass", ...(out && !item.remarks ? { remarks: "Outside tolerance" } : {}) });
  }
  function startDefect(patch: Partial<Defect> = {}) {
    setDraft((d) => ({ defect_code: "", defect_category: "", severity: "major", description: "", action_recommended: "rework", cad_x: null, cad_y: null, ...d, ...patch }));
  }
  function saveDefect(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    setDefects((all) => [...all, { ...draft, piece_number: piece, key: `new-${Date.now()}-${all.length}` }]); setDraft(null); setDirty(true);
  }
  async function save(submit: boolean): Promise<boolean> {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/qc/inspections/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        items: items.map((i) => ({ id: i.id, result: i.result, reviewed: i.reviewed, measuredValue: i.measured_value,
          // The server needs a note on every failed check; the logged defect already says it.
          remarks: i.remarks || (i.result === "fail" ? defects.find((d) => d.piece_number === i.piece_number)?.description : null) || null })),
        defects: defects.map((d) => ({ id: d.id, pieceNumber: d.piece_number, defectCode: d.defect_code, defectCategory: d.defect_category, severity: d.severity,
          description: d.description, actionRecommended: d.action_recommended, cadX: d.cad_x, cadY: d.cad_y })),
        ...(submit ? { acceptedQuantity: summary.accepted, reworkQuantity: summary.rework, rejectedQuantity: summary.rejected } : {}), submit }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Your work was not saved.");
      await load();
      setNotice(submit ? "Submitted. The report is ready, and a QA manager can now review and sign." : "Saved. You can come back and finish later.");
      return true;
    } catch (e) { setError(message(e)); return false; } finally { setBusy(false); }
  }
  async function photograph(type: "inspection_photo" | "defect_photo", defect?: Defect) {
    // A photo is attached to a saved defect, so save first when this one is new.
    if (defect && !defect.id) { if (await save(false)) setNotice("Defect saved. Choose its photo button again to take the picture."); return; }
    setCamera({ type, defect });
  }
  async function sign(event: FormEvent) {
    event.preventDefault(); setBusy(true); setSignError(""); setNotice("");
    try {
      const response = await fetch(`/api/qc/inspections/${id}/approve`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        decision: chosen, notes: reason || undefined, password, packagingVerified: confirmed[0], labelingVerified: confirmed[1], customerRequirementsVerified: confirmed[2] }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "The decision was not recorded.");
      const repairs = data.createdReworkIds?.length || 0, scrap = data.createdRejectionIds?.length || 0;
      setNotice(["Decision signed and recorded.", data.inlineCleared && "The first pieces are cleared and production can run.", data.routeSteps?.length && "The production route moved on.", repairs && `${repairs} rework order${repairs === 1 ? "" : "s"} created.`, scrap && `${scrap} rejection${scrap === 1 ? "" : "s"} recorded.`].filter(Boolean).join(" "));
      await load();
    } catch (e) { setSignError(message(e)); } finally { setBusy(false); setPassword(""); }
  }

  async function send(url: string, method: string, body?: unknown) {
    setBusy(true); setError("");
    try { const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), d = await r.json(); if (!r.ok) throw new Error(d.error || "This did not work. Try again."); return d; }
    catch (e) { setError(message(e)); return null; } finally { setBusy(false); }
  }
  async function giveTo(event: FormEvent) {
    event.preventDefault(); const done = await send(`/api/qc/inspections/${id}/assign`, "POST", { inspectorId: inspector });
    setMoving(false); if (done) { await load(); setNotice(`${done.inspector.full_name} has this inspection now, and has been told.`); }
  }
  async function markGood(x: number, y: number) { if (await send(`/api/qc/inspections/${id}/marks`, "POST", { pieceNumber: piece, area, x, y })) await loadMarks(); }
  async function discard() {
    const why = window.prompt("Discard this inspection? It stays in the records as cancelled, and the line can be checked again.\n\nWhy is it not needed?");
    if (why === null) return;
    setBusy(true); setError("");
    try { const r = await fetch(`/api/qc/inspections/${id}/discard`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: why }) }), d = await r.json(); if (!r.ok) throw new Error(d.error || "The inspection was not discarded."); await load(); setNotice("Inspection discarded."); }
    catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const gate = gated ? inspection.process?.[inspection.stage as "inline" | "midline"] : null;
  const decided = inspectionStage(inspection.status) === "decided";
  const nextStep = !decided || !gate ? null
    : gate.status === "rework" ? { text: `Waiting on rework: ${gate.openRework.map((r) => r.number).join(", ")}.`, href: `/workspace/rework?reworkId=${gate.openRework[0].id}`, link: "Open rework" }
    : gate.status === "repeat" ? { text: "Correct the process, then repeat this check on new pieces.", href: HOME[inspection.stage] || "/qc/inline", link: "Go to the board" }
    : gate.status === "passed" && inspection.stage === "inline" ? { text: "Production can run. Midline comes next, once pieces are being made.", href: "/workspace/midline_qc", link: "Go to Midline QC" }
    : gate.status === "passed" ? { text: "Midline has passed. Final QC can start when the lot is complete.", href: "/workspace/final_qc", link: "Go to Final QC" } : null;

  return <main className="inspection">
    <Link href={HOME[inspection.stage] || "/qc/inline"} className="back-link"><ChevronLeft size={15}/>{STAGE_NAMES[inspection.stage] === "Midline QC" || inspection.stage === "final" ? STAGE_NAMES[inspection.stage] : "Inline QC"}</Link>
    <header className="page-head has-photo"><ProductPhoto productId={inspection.product_id} name={inspection.product_name} size="md"/>
      <div><p className="eyebrow">{STAGE_NAMES[inspection.stage] || "Inspection"}{inspection.is_reinspection ? ", reinspection after repair" : ""}</p>
        <h1>{inspection.product_name}</h1>
        <p>{inspection.inspection_number} · {inspection.order_number}{inspection.batch_number ? `, ${inspection.batch_number}` : ""}{inspection.sales_order_number ? ` · Sales order ${inspection.sales_order_number}` : ""} · {inspection.sku} · {count} of {inspection.ordered_quantity} pieces{inspection.production_progress_pct !== null && inspection.stage === "midline" ? ` · ${inspection.production_progress_pct}% produced` : ""}</p></div>
      <span className={`pill is-${decided ? (inspection.status === "approved" ? "ok" : "bad") : open ? "info" : "warn"}`}>{words(inspection.status)}</span>
      {editable && <div className="actions">{hasPermission(role, "qc:create") && <button type="button" className="btn" disabled={busy || dirty} title={dirty ? "Save your changes first" : undefined} onClick={() => { setInspector(""); setMoving(true); }}>Give to somebody else</button>}<button type="button" className="btn" disabled={busy} onClick={() => void discard()}>Discard</button></div>}
      {!open && inspection.status !== "cancelled" && <div className="actions"><Link className="btn is-primary" href={`/qc/inspection/${id}/report`}>Report</Link><a className="btn" href={`/api/qc/inspections/${id}/report?format=pdf`} target="_blank" rel="noreferrer">PDF</a></div>}
    </header>
    <StageBar stages={INSPECTION_STAGES} current={inspectionStage(inspection.status)} label={`Inspection progress: ${words(inspection.status)}`}/>
    <div aria-live="polite">{error && <p role="alert" className="alert is-error">{error}</p>}{notice && <p role="status" className="alert is-ok">{notice}</p>}</div>
    {nextStep && <p className="alert is-next"><span>{nextStep.text}</span><Link className="btn" href={nextStep.href}>{nextStep.link}</Link></p>}
    {inspection.drawing_id && !inspection.drawing_is_current && <p className="alert is-warn">The drawing has been revised since this check started. It still shows {inspection.drawing_version}, the version used here.</p>}

    {plan && sample && <section className={`panel sample-panel ${sample.passed ? "" : "is-failed"}`} aria-labelledby="sample-title"><div><h2 id="sample-title" className="panel-title">Sample of {plan.sample} for a lot of {plan.lotSize.toLocaleString("en-IN")}</h2>
      <p className="hint">{LEVELS[plan.level].label} limits. {open ? `Measure the first ${plan.measure} pieces; look at every piece.` : ""}{plan.correction ? ` Since the last sample: ${plan.correction}` : ""}</p></div>
      <dl>{(["critical", "major", "minor"] as const).map((s) => <div key={s} className={sample.over.includes(s) ? "is-over" : undefined}><dt>{words(s)}</dt><dd>{sample.found[s]}<small> of {plan.limits[s]} allowed</small></dd></div>)}</dl>
      <p className={`pill is-${lotFailed ? "bad" : open && summary.pending ? "info" : "ok"}`}>{lotFailed ? "Lot fails" : open && summary.pending ? "Within limits so far" : "Lot passes"}</p></section>}

    {reviewable && <section className="panel" aria-labelledby="review-title"><h2 id="review-title" className="panel-title">Manager decision</h2>
      <p>{inspection.accepted_quantity} good, {inspection.rework_quantity} to repair, {inspection.rejected_quantity} scrap. Inspected by {inspection.inspector_name || "unknown"}.</p>
      {inspection.inspector_id === me?.userId ? <p className="alert is-warn">You carried out this inspection, so another QA manager must decide it.</p> :
        <form onSubmit={(e) => void sign(e)} className="decision">
          <div className="segmented" role="group" aria-label="Decision">{([["approved", "Approve"], ["rework_required", "Send for rework"], ["rejected", "Reject"]] as const).map(([value, text]) =>
            <button key={value} type="button" aria-pressed={chosen === value} disabled={value === "approved" && ((gated && !allGood) || lotFailed)} onClick={() => setDecision(value)}>{text}</button>)}</div>
          {lotFailed && <p className="alert is-error">The sample is over its limits, so this lot cannot be accepted.</p>}
          {gated && !allGood && <p className="hint">Approve is available only when every piece is good.</p>}
          <p className="hint">{chosen === "approved" ? (inspection.stage === "inline" ? "Releases the line for production." : inspection.stage === "midline" ? "Lets the line move on to Final QC." : plan ? `Clears ${(plan.lotSize - inspection.rework_quantity - inspection.rejected_quantity).toLocaleString("en-IN")} pieces for dispatch: the whole lot, less the bad pieces found.` : inspection.stage === "final" ? "Issues the dispatch clearance." : "Accepts this check.")
            : chosen === "rework_required" ? plan ? "Holds the whole lot and creates rework orders for the bad pieces found. Sort or correct the rest, then start a new Final QC." : "Creates rework orders for repairs and rejections for scrap. The line waits until repairs pass reinspection."
            : plan ? "Holds the whole lot. It must be sorted or corrected and checked again." : gated ? "Holds the line. The process must be corrected and this check repeated." : "Records the pieces as rejected."}</p>
          <label className="field">{chosen === "approved" ? "Notes (optional)" : "Reason"}<textarea rows={2} maxLength={4000} required={chosen !== "approved"} value={reason} onChange={(e) => setReason(e.target.value)}/></label>
          {inspection.stage === "final" && chosen === "approved" && <fieldset className="checks"><legend>Confirm before clearance</legend>
            {inspection.packing_ahead && <p className="hint">Packing and labels are checked in the packing step, after this approval.</p>}
            {["Packaging", "Labels", "Customer requirements"].map((text, i) => (inspection.packing_ahead && i < 2) ? null : <label key={text}><input type="checkbox" checked={confirmed[i]} onChange={(e) => setConfirmed((c) => c.map((v, k) => (k === i ? e.target.checked : v)))}/>{text} checked</label>)}</fieldset>}
          <SignatureField signerName={me?.fullName} value={password} onChange={setPassword} error={signError}
            meaning={chosen === "approved" ? "Approve the inspection result" : chosen === "rejected" ? "Reject the inspected quantity" : "Send the inspection for rework"}/>
          <button className="btn is-primary" disabled={busy || !password || (chosen !== "approved" && !reason.trim()) || (inspection.stage === "final" && chosen === "approved" && (inspection.packing_ahead ? !confirmed[2] : !confirmed.every(Boolean)))}>{busy ? "Recording…" : "Sign and record"}</button>
        </form>}
    </section>}

    <nav className="piece-bar" aria-label="Pieces">
      <button type="button" className="icon-btn" aria-label="Previous piece" disabled={piece <= 1} onClick={() => { setPiece(piece - 1); setDraft(null); }}><ChevronLeft size={18}/></button>
      {count <= 20 ? <div className="piece-list">{summary.outcomes.map((o, n) => <button key={n} type="button" className={`piece is-${o}`} aria-current={piece === n + 1 ? "true" : undefined}
        aria-label={`Piece ${n + 1}: ${OUTCOME_LABEL[o]}`} onClick={() => { setPiece(n + 1); setDraft(null); }}>{n + 1}</button>)}</div>
        : <label className="field is-inline">Piece<select value={piece} onChange={(e) => { setPiece(Number(e.target.value)); setDraft(null); }}>{summary.outcomes.map((o, n) => <option key={n} value={n + 1}>{n + 1}: {OUTCOME_LABEL[o]}</option>)}</select></label>}
      <button type="button" className="icon-btn" aria-label="Next piece" disabled={piece >= count} onClick={() => { setPiece(piece + 1); setDraft(null); }}><ChevronRight size={18}/></button>
      <p className="piece-totals"><span className="is-accepted">{summary.accepted} good</span><span className="is-rework">{summary.rework} repair</span><span className="is-rejected">{summary.rejected} scrap</span>{summary.pending > 0 && <span>{summary.pending} left</span>}</p>
    </nav>

    <div className="inspection-grid">
      <section className="panel" aria-labelledby="checks-title">
        <div className="panel-head"><h2 id="checks-title" className="panel-title">Piece {piece} checks <span className={`pill is-${outcome === "accepted" ? "ok" : outcome === "pending" ? "info" : "bad"}`}>{OUTCOME_LABEL[outcome]}</span></h2>
          {editable && <button type="button" className="btn" onClick={() => { setDirty(true); setItems((all) => all.map((i) => i.piece_number === piece && !i.reviewed && i.item_type !== "measurement" ? { ...i, result: "pass", reviewed: true } : i)); }}
            disabled={!mine.some((i) => !i.reviewed && i.item_type !== "measurement")}><Check size={16}/>Pass the rest</button>}
          {editable && plan && summary.pending > 1 && <button type="button" className="btn" onClick={passOthers}>All other pieces are good</button>}</div>
        {inspection.quality_requirements?.checklist && <p className="hint">Checklist {inspection.quality_requirements.checklist.reference}, version {inspection.quality_requirements.checklist.version}</p>}
        {!inspection.quality_requirements?.checklist && !inspection.is_reinspection && <p className="hint">Suggested checks. Nobody has approved a checklist for this product yet.{hasPermission(role, "qc:manage_templates") && <> <Link className="link" href={`/qc/checklists?product=${inspection.product_id}&stage=${inspection.stage}`}>Set one up</Link></>}</p>}
        {!mine.length && <p className="hint">No checks are set up for this piece.</p>}
        <ul className="check-list">{mine.map((item) => {
          const measured = item.item_type === "measurement", off = measured && isOutOfTolerance(item), delta = measured && item.measured_value !== null && item.nominal_value !== null ? item.measured_value - item.nominal_value : null;
          return <li key={item.id} className={item.reviewed ? `is-${item.result}` : undefined}>
            <div className="check-name"><strong>{item.item_name}</strong>
              {measured && <span>Target {item.nominal_value ?? "not set"} {item.unit || "mm"}{item.tolerance_mm !== null ? `, ± ${item.tolerance_mm}` : ", no tolerance set"}</span>}</div>
            {measured && <label className="measure"><span className="sr-only">Measured {item.item_name}</span><input type="number" inputMode="decimal" step="any" placeholder="Measured" disabled={!editable} value={item.measured_value ?? ""} onChange={(e) => measure(item, e.target.value)}/>
              {delta !== null && <span className={off ? "is-off" : "is-in"}>{delta > 0 ? "+" : ""}{+delta.toFixed(2)}</span>}</label>}
            <div className="results" role="group" aria-label={`Result for ${item.item_name}`}>{(["pass", "fail", "na"] as const).map((r) => <button key={r} type="button" className={`is-${r}`} aria-pressed={item.reviewed && item.result === r}
              disabled={!editable || (r !== "fail" && off) || (measured && item.measured_value === null)} onClick={() => setResult(item, r)}>{r === "na" ? "N/A" : r === "pass" ? "Pass" : "Fail"}</button>)}</div>
            {(item.result === "fail" && item.reviewed || item.remarks) && <input className="check-note" aria-label={`Note for ${item.item_name}`} placeholder="Note" disabled={!editable} value={item.remarks || ""} onChange={(e) => change(item.id, { remarks: e.target.value })}/>}
          </li>; })}</ul>
      </section>

      <div className="inspection-side">
        <section className="panel" aria-labelledby="drawing-title">
          {inspection.construction_specs && <details className="mb-3" open><summary>Construction details</summary><p className="pre-line mt-2">{inspection.construction_specs}</p></details>}
          <div className="panel-head"><h2 id="drawing-title" className="panel-title">Drawing</h2>{inspection.drawing_id && <span className="hint">{inspection.drawing_number} {inspection.drawing_version}</span>}</div>
          {inspection.drawing_id ? <CadViewer url={`/api/products/${inspection.product_id}/drawings/${inspection.drawing_id}/view`} fileName={inspection.drawing_file_name} mimeType={inspection.drawing_mime_type}
            title={`${inspection.product_name} drawing`} pins={pins} onPin={editable ? (cad_x, cad_y) => (area ? void markGood(cad_x, cad_y) : startDefect({ cad_x, cad_y })) : undefined}/>
            : <p className="alert is-warn">This product has no drawing. Add one under Products to compare pieces against it.</p>}
          {editable && marks.ready && inspection.drawing_id && <label className="field">When I tap the drawing<select value={area} onChange={(e) => setArea(e.target.value as typeof area)}><option value="">Log a defect there</option>{Object.entries(AREAS).map(([v, t]) => <option key={v} value={v}>Mark this {t.toLowerCase()} as good</option>)}</select></label>}
          {myMarks.length > 0 && <ul className="mark-list">{myMarks.map((m) => <li key={m.id} className="pill is-ok">{AREAS[m.area]} good{editable && <button type="button" aria-label={`Remove the mark on ${AREAS[m.area].toLowerCase()}`} disabled={busy} onClick={() => void send(`/api/qc/inspections/${id}/marks?mark=${m.id}`, "DELETE").then((d) => d && loadMarks())}><Trash2 size={13}/></button>}</li>)}</ul>}
        </section>
        <section className="panel" aria-labelledby="defects-title">
          <div className="panel-head"><h2 id="defects-title" className="panel-title">Defects on piece {piece}</h2>{editable && !draft && <button type="button" className="btn" onClick={() => startDefect()}><Plus size={16}/>Log defect</button>}</div>
          {draft && <form className="defect-form" onSubmit={saveDefect}>
            <SearchSelect label="Defect type" required value={draft.defect_code} options={defectTypes.map((d) => ({ value: d.code, label: d.label, keywords: `${d.code} ${d.category}` }))}
              onChange={(code) => { const type = defectTypes.find((d) => d.code === code); setDraft({ ...draft, defect_code: code, defect_category: type?.category || "General", description: draft.description || type?.label || "" }); }}/>
            <label className="field">What is wrong<textarea rows={2} required minLength={2} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })}/></label>
            <div className="form-grid"><label className="field">Severity<select value={draft.severity} onChange={(e) => setDraft({ ...draft, severity: e.target.value as Defect["severity"] })}><option value="minor">Minor</option><option value="major">Major</option><option value="critical">Critical</option></select></label>
              <label className="field">What to do<select value={draft.action_recommended} onChange={(e) => setDraft({ ...draft, action_recommended: e.target.value as Defect["action_recommended"] })}>{Object.entries(ACTIONS).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label></div>
            <p className="hint">{draft.cad_x === null ? "Tap the drawing to mark where it is." : "Marked on the drawing. Tap again to move it."}</p>
            <div className="actions"><button className="btn is-primary" disabled={!draft.defect_code}>Add defect</button><button type="button" className="btn" onClick={() => setDraft(null)}>Cancel</button></div>
          </form>}
          {!myDefects.length && !draft && <p className="hint">None logged.</p>}
          <ul className="defect-list">{myDefects.map((d) => <li key={d.key}><span className="defect-no">{defects.indexOf(d) + 1}</span><div><strong>{defectTypes.find((t) => t.code === d.defect_code)?.label || d.defect_code}</strong><p>{d.description}</p><small>{words(d.severity)} · {ACTIONS[d.action_recommended]}</small></div>
            {editable && <span className="row-actions"><button type="button" className="icon-btn" aria-label={`Photograph defect ${defects.indexOf(d) + 1}`} disabled={busy} onClick={() => void photograph("defect_photo", d)}><Camera size={16}/></button>
              <button type="button" className="icon-btn" aria-label={`Remove defect ${defects.indexOf(d) + 1}`} onClick={() => { setDirty(true); setDefects((all) => all.filter((x) => x.key !== d.key)); }}><Trash2 size={16}/></button></span>}</li>)}</ul>
        </section>
        <section className="panel" aria-labelledby="photos-title">
          <div className="panel-head"><h2 id="photos-title" className="panel-title">Photos of piece {piece}</h2>{editable && <span className="row-actions"><button type="button" className="btn" onClick={() => void photograph("inspection_photo")}><Camera size={16}/>Take photo</button>
            {bad > 0 && <button type="button" className="btn" onClick={() => void photograph("defect_photo")}>Defect photo</button>}</span>}</div>
          {!evidence.some((e) => e.piece_number === piece) ? <p className="hint">None yet.{evidence.length > 0 && ` ${evidence.length} on other pieces.`}</p>
            : <ul className="photo-grid">{evidence.filter((e) => e.piece_number === piece).map((e) => <li key={e.id}><button type="button" onClick={() => setViewing(e)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/qc/evidence/${e.id}/view?variant=watermarked`} alt={e.evidence_type === "defect_photo" ? `Defect on piece ${piece}` : `Piece ${piece}`} loading="lazy"/></button>
              {hasPermission(role, "products:manage") && e.evidence_type !== "defect_photo" && <button type="button" className="link" disabled={busy} onClick={() => { setBusy(true); setError(""); saveProductPicture(inspection.product_id, { evidenceId: e.id }).then(() => setNotice("This photo is now the product picture.")).catch((x) => setError(message(x))).finally(() => setBusy(false)); }}>Use as product picture</button>}</li>)}</ul>}
        </section>
      </div>
    </div>

    <nav className="quick-links" aria-label="Related records"><Link href={`/operations?${new URLSearchParams({ view: "trace", q: inspection.order_number })}`}>Order trace</Link>
      <Link href={`/operations?${new URLSearchParams({ view: "history", q: inspection.sku })}`}>Earlier defects on this product</Link><Link href={`/qc/tests?inspectionId=${id}`}>Test results</Link>
      {inspection.rework_order_id && <Link href={`/workspace/rework?reworkId=${inspection.rework_order_id}`}>Rework order</Link>}</nav>
    {!open && inspection.status !== "cancelled" && <InspectionAmendments id={id} canApprove={hasPermission(role, "qc:approve")} canRequest={hasPermission(role, "qc:update_all") || hasPermission(role, "qc:approve") || (hasPermission(role, "qc:update_assigned") && inspection.inspector_id === me?.userId)}/>}

    {editable && <footer className="submit-bar">
      <div>{todo.length ? <><strong>Before you submit</strong><ul>{todo.map((t) => <li key={t.text}>{t.go ? <button type="button" onClick={() => { setPiece(t.go!); window.scrollTo({ top: 0, behavior: "smooth" }); }}>{t.text}</button> : t.text}</li>)}</ul></>
        : <><strong>Ready to submit</strong><p>{summary.accepted} good, {summary.rework} to repair, {summary.rejected} scrap</p></>}</div>
      <div className="actions"><button type="button" className="btn" disabled={busy || !dirty} onClick={() => void save(false)}>{dirty ? "Save draft" : "Saved"}</button>
        <button type="button" className="btn is-primary" disabled={busy || !!todo.length || !!draft} onClick={() => void save(true)}>{busy ? "Saving…" : "Submit for approval"}</button></div>
    </footer>}

    {moving && <Dialog title="Give this inspection to" onClose={() => setMoving(false)}><form className="space-y-4" onSubmit={(e) => void giveTo(e)}><InspectorPicker show required value={inspector} onChange={setInspector} exclude={inspection.inspector_id}/>
      <p className="hint">Everything recorded so far stays. They are told straight away.</p><div className="actions"><button className="btn is-primary" disabled={busy || !inspector}>Give</button><button type="button" className="btn" onClick={() => setMoving(false)}>Cancel</button></div></form></Dialog>}
    {camera && <CameraEvidenceModal isOpen onClose={() => setCamera(null)} inspectionId={id} stage={inspection.stage as "inline"} orderNumber={inspection.order_number} sku={inspection.sku} productName={inspection.product_name}
      companyName={me?.tenantName || ""} companyWatermark={me?.tenantName || ""} inspectionNumber={inspection.inspection_number} inspectorName={me?.fullName || ""} pieceNumber={camera.defect?.piece_number || piece}
      defectId={camera.defect?.id || null} defectCode={camera.defect?.defect_code || null} evidenceType={camera.type} showToast={(type, text) => (type === "error" ? setError(text) : setNotice(text))}
      onEvidenceUploaded={async () => { setCamera(null); await loadEvidence(); }}/>}
    {viewing && <EvidenceViewerModal evidence={viewing} onClose={() => setViewing(null)} canViewOriginal={role === "QA_MANAGER"}/>}
  </main>;
}
