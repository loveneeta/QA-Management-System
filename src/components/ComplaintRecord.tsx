"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ChevronLeft, QrCode } from "lucide-react";
import { ComplaintEvidenceGallery } from "@/components/ComplaintEvidenceGallery";
import { Dialog } from "@/components/Dialog";
import { PhotoEvidencePicker } from "@/components/PhotoEvidencePicker";
import { ProductPhoto } from "@/components/ProductPhoto";
import { FormSearchSelect } from "@/components/SearchSelect";
import { RecordForm, sendJson } from "@/components/RecordForm";
import { SignatureField } from "@/components/SignatureField";
import { StageBar } from "@/components/StageBar";
import { complaintActions, complaintLabel, complaintReference, complaintWaitingFor, type ComplaintAction } from "@/lib/complaints/status";
import { COMPLAINT_STAGES, complaintStage } from "@/lib/quality/case-stages";
import { STANDARD_DEFECTS } from "@/lib/quality/defect-catalog";
import { openRecord } from "@/lib/use-open-new";

type Text = string | null;
type Step = { id: string; action: string; at: string; actor: Text; from: Text; to: Text; dismissed: boolean; category: Text; text: Text };
type Data = { record: { id: string; kind: string; product_id: Text; title: string; description: string; status: string; defect_code: Text; created_at: string; due_date: Text; owner_id: Text; reporter_id: Text; fixed_by: Text; overdue: boolean; corrective_action: Text; effectiveness: Text;
    sku: Text; product_name: Text; order_number: Text; department: Text; owner_name: Text; reporter_name: Text };
  evidence: { id: string; category: Text }[]; related: { id: string; kind: string; title: string; status: string }[]; timeline: Step[]; owners: { id: string; full_name: string }[]; departments: { id: string; name: string }[]; manager: boolean; userId: string; userName: string; roleId: string };
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const day = (d: string) => new Date(d.length === 10 ? `${d}T00:00:00` : d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** What happened, in one sentence. */
function sentence(s: Step): string {
  const who = s.actor || "Someone";
  if (s.action === "create") return `${who} reported this`;
  if (s.action === "details_changed") return `${who} corrected the report`;
  if (s.action === "comment") return `${who} wrote`;
  if (s.action === "evidence_added") return `${who} added a photo of the fix`;
  switch (s.to) {
    case "assigned": return s.from === "assigned" || s.from === "in_progress" ? `${who} gave this to someone else` : `${who} accepted this and chose who fixes it`;
    case "in_progress": return s.from === "assigned" ? `${who} started the fix` : `${who} sent it back for more work`;
    case "awaiting_qc": return `${who} said it is fixed`;
    case "closed": return s.dismissed ? `${who} closed this, no action needed` : `${who} checked the fix and closed this`;
    case "reopened": return `${who} reopened this`;
    default: return `${who} moved this to ${complaintLabel(s.to || "").toLowerCase()}`;
  }
}
const CHOICES: Partial<Record<ComplaintAction, { label: string; status: string; done: string }>> = {
  assign: { label: "Accept and assign", status: "assigned", done: "Assigned. They have been told." }, dismiss: { label: "No action needed", status: "closed", done: "Closed. The person who reported it has been told why." },
  start: { label: "Start the fix", status: "in_progress", done: "Started." }, fixed: { label: "It is fixed", status: "awaiting_qc", done: "Sent to the QA managers to check." }, reassign: { label: "Give to someone else", status: "assigned", done: "Reassigned." },
  confirm: { label: "Fix is good, close it", status: "closed", done: "Signed and closed." }, send_back: { label: "Send back", status: "in_progress", done: "Sent back for more work." }, reopen: { label: "Reopen", status: "reopened", done: "Reopened." },
};

export function ComplaintRecord({ id }: { id: string }) {
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<ComplaintAction | null>(null);
  const [password, setPassword] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const [qr, setQr] = useState("");
  const [editing, setEditing] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`/api/quality/cases/${encodeURIComponent(id)}`, { signal, cache: "no-store" }), body = await response.json();
      if (!response.ok) throw new Error(body.error || "This complaint could not be opened.");
      if (body.record.kind === "capa") { router.replace(`/quality/${id}`); return; }
      setData(body); setError("");
    } catch (e) { if (!signal?.aborted) setError(message(e)); }
  }, [id, router]);
  useEffect(() => { const c = new AbortController(); void load(c.signal); return () => c.abort(); }, [load]);
  const back = <Link href="/complaints" className="back-link"><ChevronLeft size={15}/>All complaints</Link>;
  if (!data) return <main className="space-y-4">{back}{error ? <p role="alert" className="alert is-error">{error} <button type="button" className="btn" onClick={() => void load()}>Try again</button></p> : <p role="status">Opening complaint…</p>}</main>;

  const { record: r } = data, person = { roleId: data.roleId, userId: data.userId }, actions = complaintActions(person, r);
  const steps = (["assign", "dismiss", "start", "fixed", "confirm", "send_back", "reassign", "reopen"] as const).filter((a) => actions.includes(a));
  const chosen = choice && actions.includes(choice) ? choice : null, signed = chosen === "confirm" || chosen === "dismiss";
  const before = data.evidence.filter((e) => e.category !== "after").map((e) => e.id), after = data.evidence.filter((e) => e.category === "after").map((e) => e.id);
  const ownFix = data.manager && ["awaiting_qc", "resolved"].includes(r.status) && !actions.includes("confirm");
  const call = async (url: string, method: string, body: unknown) => { const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), result = await response.json(); if (!response.ok) throw new Error(result.error || "Your change was not saved."); return result; };
  async function run(work: () => Promise<void>, done: string) {
    setBusy(true); setFormError(""); setNotice("");
    try { await work(); await load(); setChoice(null); setNotice(done); } catch (e) { setFormError(message(e)); } finally { setBusy(false); setPassword(""); }
  }
  const sendPhotos = async () => { const left = [...photos]; while (left.length) { await call(`/api/quality/cases/${r.id}/evidence`, "POST", { category: "after", photo: left[0] }); left.shift(); setPhotos([...left]); } };
  const pick = (a: ComplaintAction | null) => { setChoice(a); setFormError(""); setNotice(""); setPassword(""); };
  function take(a: ComplaintAction, fields: Record<string, unknown> = {}) {
    const c = CHOICES[a]!;
    void run(async () => { if (a === "fixed") await sendPhotos(); await call("/api/complaints", "PATCH", { id: r.id, status: c.status, ...fields, ...(a === "confirm" || a === "dismiss" ? { password } : {}) }); }, c.done);
  }
  const submit = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); if (chosen) take(chosen, Object.fromEntries([...new FormData(e.currentTarget)].filter(([k, v]) => v !== "" && k !== "password"))); };
  const area = (name: string, label: string, hint?: string) => <label className="field">{label}<textarea name={name} rows={3} required minLength={3} maxLength={5000} placeholder={hint}/></label>;
  const today = new Date().toLocaleDateString("en-CA");

  return <main className="space-y-4">{back}
    <header className="page-head has-photo"><ProductPhoto productId={r.product_id} name={r.product_name || ""} size="md"/><div><p className="eyebrow">{complaintReference(r.id)}</p><h1>{r.title}</h1><p>Reported by {r.reporter_name || "unknown"}, {day(r.created_at)}</p></div>
      <div className="actions">{r.overdue && <span className="pill is-bad">Overdue</span>}<span className={`pill is-${r.status === "closed" ? "ok" : "info"}`}>{complaintLabel(r.status)}</span></div></header>
    <StageBar stages={COMPLAINT_STAGES} current={complaintStage(r.status)} label={`Progress: ${complaintLabel(r.status)}`}/>
    <div aria-live="polite">{notice && <p role="status" className="alert is-ok">{notice}</p>}{error && <p role="alert" className="alert is-error">Showing the last loaded version. {error}</p>}</div>
    <div className="complaint-layout">
      <section className="panel next-panel" aria-labelledby="next-title"><h2 id="next-title" className="panel-title">{steps.length ? "What happens next?" : "Where it stands"}</h2>
        {!steps.length && <p>{complaintWaitingFor(r)}</p>}
        {ownFix && <p className="alert is-warn">You fixed this or recorded the fix, so another manager must check and close it.</p>}
        {steps.length > 0 && !chosen && <div className="choice-list">{steps.map((a, i) => <button key={a} type="button" className={i === 0 && a !== "reopen" ? "btn is-primary" : "btn"} disabled={busy} onClick={() => (a === "start" ? take(a) : pick(a))}>{CHOICES[a]!.label}</button>)}</div>}
        {chosen && <form key={chosen} className="space-y-4" onSubmit={submit}><h3>{CHOICES[chosen]!.label}</h3>
          {(chosen === "assign" || chosen === "reassign") && <><FormSearchSelect label={r.owner_name && chosen === "reassign" ? `Who fixes it? (now ${r.owner_name})` : "Who fixes it?"} name="ownerId" required options={data.owners.map((o) => ({ value: o.id, label: o.full_name }))}/>
            <FormSearchSelect label={r.department ? `Department (now ${r.department})` : "Department"} name="departmentId" required={!r.department} options={data.departments.map((d) => ({ value: d.id, label: d.name }))}/>
            <label className="field">Fix it by<input type="date" name="dueDate" required min={today} defaultValue={r.due_date && r.due_date >= today ? r.due_date : ""}/></label>
            <label className="field">Instructions (optional)<textarea name="note" rows={2} maxLength={5000}/></label></>}
          {chosen === "fixed" && <>{area("correctiveAction", "What did you do to fix it?", "Refitted the leg and re-glued the joint")}<div><p className="field">Photos of the fix</p><PhotoEvidencePicker photos={photos} onChange={setPhotos} max={3} order={r.order_number || undefined} sku={r.sku || undefined}/></div></>}
          {chosen === "send_back" && area("note", "What still needs fixing?")}{chosen === "reopen" && area("note", "What is still wrong?")}
          {chosen === "confirm" && area("effectiveness", "How did you check it?", "Looked at the piece and tested the joint")}{chosen === "dismiss" && area("effectiveness", "Why is no action needed?", "Same as an earlier report, or not a fault")}
          {signed && <SignatureField signerName={data.userName} value={password} onChange={setPassword} meaning={chosen === "confirm" ? "I checked the fix and close this complaint" : "This complaint needs no action"}/>}
          {formError && <p role="alert" className="alert is-error">{formError}</p>}
          <div className="actions"><button className="btn is-primary" disabled={busy || (signed && !password)}>{busy ? "Saving…" : signed ? "Sign and close" : chosen === "fixed" ? "Send for checking" : CHOICES[chosen]!.label}</button><button type="button" className="btn" disabled={busy} onClick={() => pick(null)}>Back</button></div></form>}
        {!chosen && formError && <p role="alert" className="alert is-error mt-3">{formError}</p>}
        {(r.owner_name || r.due_date) && r.status !== "closed" && <dl className="facts mt-4">{r.owner_name && <div><dt>Fixing it</dt><dd>{r.owner_name}</dd></div>}{r.department && <div><dt>Department</dt><dd>{r.department}</dd></div>}{r.due_date && <div><dt>Due</dt><dd className={r.overdue ? "is-late" : undefined}>{day(r.due_date)}</dd></div>}</dl>}
      </section>
      <div className="space-y-4 min-w-0">
        <section className="panel space-y-3" aria-labelledby="wrong-title"><div className="panel-head"><h2 id="wrong-title" className="panel-title">What is wrong</h2>{actions.includes("edit") && <button type="button" className="btn" onClick={() => setEditing(true)}>Edit</button>}</div><ComplaintEvidenceGallery ids={before} title=""/>{!before.length && <p className="hint">No photos.</p>}<p className="whitespace-pre-wrap">{r.description}</p>
          <dl className="facts"><div><dt>Product</dt><dd>{r.product_id ? <button type="button" className="link" onClick={() => openRecord("product", r.product_id!)}>{r.product_name}</button> : "Not set"}</dd></div><div><dt>Order</dt><dd>{r.order_number || "Not set"}</dd></div><div><dt>Kind of problem</dt><dd>{STANDARD_DEFECTS.find((d) => d.code === r.defect_code)?.label || r.defect_code || "Not set"}</dd></div></dl></section>
        {(r.corrective_action || after.length > 0 || r.effectiveness) && <section className="panel space-y-3" aria-labelledby="fix-title"><h2 id="fix-title" className="panel-title">{r.corrective_action || after.length ? "The fix" : "Outcome"}</h2><ComplaintEvidenceGallery ids={after} title=""/>{r.corrective_action && <p className="whitespace-pre-wrap">{r.corrective_action}</p>}{r.effectiveness && <p className="hint">{r.corrective_action ? "Checked: " : ""}{r.effectiveness}</p>}</section>}
        <section className="panel" aria-labelledby="history-title"><h2 id="history-title" className="panel-title">Conversation and history</h2><ol className="timeline">{data.timeline.map((s) => <li key={s.id} className={s.action === "comment" ? "is-comment" : undefined}><p><strong>{sentence(s)}</strong> <small>{new Date(s.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</small></p>{s.text && <p className="timeline-text">{s.text}</p>}</li>)}</ol>
          {actions.includes("comment") && <form className="comment-form" onSubmit={(e) => { e.preventDefault(); void run(async () => { await call("/api/complaints/comments", "POST", { id: r.id, comment }); setComment(""); }, "Message added."); }}><label className="field">Write a message<textarea rows={2} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Everyone on this complaint can read it"/></label><button className="btn" disabled={busy || !comment.trim()}>Send</button></form>}</section>
        {data.manager && <section className="panel space-y-3" aria-labelledby="more-title"><h2 id="more-title" className="panel-title">Prevent it from happening again</h2>
          {data.related.map((x) => <p key={x.id}><Link className="link" href={`/${x.kind === "capa" ? "quality" : "complaints"}/${x.id}`}>{x.title}</Link> <span className="hint">{x.kind === "capa" ? "CAPA" : "Complaint"}, {x.status.replaceAll("_", " ")}</span></p>)}
          <div className="actions"><button type="button" className="btn" disabled={busy} onClick={() => void run(async () => { const made = await call("/api/quality", "POST", { action: "create", kind: "capa", title: `Prevent: ${r.title}`.slice(0, 200), description: r.description, sku: r.sku || undefined, order: r.order_number || undefined, parentId: r.id }); router.push(`/quality/${made.case.id}`); }, "CAPA created.")}>Start a CAPA</button>
            {r.order_number && r.sku && <button type="button" className="btn" onClick={() => void run(async () => { const response = await fetch(`/api/complaints/qr?${new URLSearchParams({ order: r.order_number!, sku: r.sku! })}`), b = await response.json(); if (!response.ok) throw new Error(b.error); setQr(b.image); }, "")}><QrCode size={16}/>QR code for reports</button>}</div></section>}
      </div>
    </div>
    {editing && <RecordForm title="Correct this report" onClose={() => setEditing(false)} fields={[{ name: "title", label: "Title", required: true, minLength: 3, maxLength: 200, value: r.title, wide: true }, { name: "defectCode", label: "Kind of problem", type: "select", required: true, value: r.defect_code, wide: true, options: [...STANDARD_DEFECTS.map((d) => ({ value: d.code as string, label: d.label as string })), ...(r.defect_code && !STANDARD_DEFECTS.some((d) => d.code === r.defect_code) ? [{ value: r.defect_code, label: r.defect_code }] : [])] }, { name: "description", label: "Description", type: "textarea", required: true, minLength: 3, maxLength: 5000, value: r.description }]}
      save={async (v) => { await sendJson("/api/complaints/details", "PATCH", { id: r.id, ...v }); await load(); setNotice("Report corrected."); }}/>}
    {qr && <Dialog title="Report problems with this product" onClose={() => setQr("")}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={qr} alt="QR code that opens the report form for this product" className="mx-auto h-64 w-64"/><p className="hint text-center">Scanning opens the report form with this order and product filled in. People sign in first. It works for 7 days.</p></Dialog>}
  </main>;
}
