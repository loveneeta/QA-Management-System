"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ComplaintEvidenceGallery } from "@/components/ComplaintEvidenceGallery";
import { ProductPhoto } from "@/components/ProductPhoto";
import { FormSearchSelect } from "@/components/SearchSelect";
import { RecordForm, sendJson } from "@/components/RecordForm";
import { SignatureField } from "@/components/SignatureField";
import { StageBar } from "@/components/StageBar";
import { CAPA_STAGES, CAPA_TRANSITIONS, type CaseKind } from "@/lib/quality/case-stages";

type Text = string | null;
type CaseData = {
  record: { id: string; kind: CaseKind; product_id: Text; title: string; description: string; status: string; defect_code: Text; source: Text; created_at: string;
    closed_at: Text; due_date: Text; owner_id: Text; overdue: boolean; suspected_root_cause: Text; confirmed_root_cause: Text; root_cause: Text;
    corrective_action: Text; preventive_action: Text; effectiveness: Text; sku: Text; product_name: Text; order_number: Text;
    department: Text; owner_name: Text; reporter_name: Text };
  evidence: { id: string; category: Text }[];
  actions: { id: string; description: string; owner_id: string; owner_name: Text; due_date: string; completed_at: Text; completion_note: Text; overdue: boolean }[];
  related: { id: string; kind: CaseKind; title: string; status: string }[];
  events: { id: string; action: string; created_at: string; actor_name: Text; details: Record<string, unknown> | null }[] | null;
  owners: { id: string; full_name: string }[]; departments: { id: string; name: string }[];
  manager: boolean; userId: string; userName: string;
};
type Tab = "details" | "actions" | "evidence" | "related" | "history";

const field = "min-h-11 w-full border border-slate-300 bg-white px-3 py-2 text-slate-900";
const primary = "min-h-11 bg-qa-navy px-4 py-2 font-semibold text-white disabled:opacity-50";
const secondary = "min-h-11 border border-slate-300 bg-white px-4 py-2 font-semibold text-qa-navy disabled:opacity-50";
const label = (value: string) => value.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const EVENT_LABELS: Record<string, string> = { create: "Record created", status_changed: "Status changed", update: "Status changed",
  addAction: "Action added", completeAction: "Action completed", evidence_added: "Photo added" };

function eventDetail(details: Record<string, unknown> | null): string {
  if (!details) return "";
  const text = (key: string) => (typeof details[key] === "string" && details[key] ? String(details[key]) : "");
  const to = text("to") || text("status");
  return [text("from") && to ? `${label(text("from"))} to ${label(to)}` : to && `Moved to ${label(to)}`,
    text("note") || text("description"), text("category") && `${label(text("category"))} correction`,
    text("signedBy") && `Signed by ${text("signedBy")}`].filter(Boolean).join(" · ");
}

function readPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return <div><dt>{name}</dt><dd>{children || <span className="text-slate-500">Not set</span>}</dd></div>;
}

/** One CAPA. Complaints have their own, simpler page. */
export function CaseRecord({ id }: { id: string }) {
  const router = useRouter();
  const [data, setData] = useState<CaseData | null>(null);
  const [tab, setTab] = useState<Tab>("details");
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [signError, setSignError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [password, setPassword] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`/api/quality/cases/${encodeURIComponent(id)}`, { signal, cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "This record could not be loaded.");
      if (body.record.kind === "complaint") { router.replace(`/complaints/${id}`); return; }
      setData(body); setError("");
    } catch (e) { if (!signal?.aborted) setError(message(e)); }
  }, [id, router]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function send(url: string, method: string, body: unknown, done: string, fail = setFormError): Promise<boolean> {
    setBusy(true); setFormError(""); setSignError(""); setNotice("");
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Your change was not saved.");
      setNotice(done);
      await load();
      return true;
    } catch (e) { fail(message(e)); return false; } finally { setBusy(false); setPassword(""); }
  }

  const back = { href: "/quality#capa", text: "All CAPA records" };
  if (!data) return <main className="space-y-4">
    <Link href={back.href} className="text-sm text-blue-700 underline">{back.text}</Link>
    {error ? <p role="alert" className="task-empty">{error} <button type="button" onClick={() => void load()}>Try again</button></p>
      : <p role="status">Loading record…</p>}
  </main>;

  const { record, manager } = data;
  const nextStatuses = manager ? CAPA_TRANSITIONS[record.status] || [] : [];
  const next = nextStatuses.includes(target) ? target : nextStatuses[0] || "";
  const closing = next === "closed";
  const reopening = record.status === "closed";
  const moveLabel = reopening ? "Reopen" : `Move to ${label(next).toLowerCase()}`;
  const ownWork = record.owner_id === data.userId;
  const openActions = data.actions.filter((a) => !a.completed_at).length;
  const active = ["open", "assigned"].includes(record.status);
  const canAddPhoto = active && (manager || ownWork || data.actions.some((a) => a.owner_id === data.userId));
  const cause = record.confirmed_root_cause || record.root_cause;
  const blocked = closing && ownWork ? "You own this record, so another manager must verify and close it."
    : ["resolved", "closed"].includes(next) && openActions ? `Complete the ${openActions} open action${openActions === 1 ? "" : "s"} first.` : "";
  const tabs: [Tab, string][] = [["details", "Details"], ["actions", `Actions (${data.actions.length})`],
    ["evidence", `Evidence (${data.evidence.length})`], ["related", `Related (${data.related.length})`],
    ...(data.events ? [["history", "History"] as [Tab, string]] : [])];

  async function move(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries([...new FormData(event.currentTarget)].filter(([, value]) => value !== ""));
    const body = { ...values, id: record.id, status: next, ...(closing ? { password } : {}) };
    const done = closing ? "Signed and closed." : `Moved to ${label(next).toLowerCase()}.`;
    const fail = closing ? setSignError : setFormError;
    if (await send("/api/quality", "POST", { ...body, action: "update" }, done, fail)) setTarget("");
  }
  async function submitAction(event: FormEvent<HTMLFormElement>, action: "addAction" | "completeAction", done: string) {
    event.preventDefault();
    const form = event.currentTarget;
    if (await send("/api/quality", "POST", { ...Object.fromEntries(new FormData(form)), action }, done)) form.reset();
  }
  async function addPhoto(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const file = values.get("photo");
    if (!(file instanceof File) || !file.size) return;
    if (file.size > 3 * 1024 * 1024) { setFormError("Photo must be 3 MB or smaller."); return; }
    try {
      const photo = await readPhoto(file);
      if (await send(`/api/quality/cases/${record.id}/evidence`, "POST", { category: values.get("category"), photo }, "Photo added.")) form.reset();
    } catch (e) { setFormError(message(e)); }
  }
  const needsAssignment = next === "assigned";
  const area = (name: string, text: string, required = false, current: Text = null) => <label className="block text-sm font-medium sm:col-span-2">
    {text}{required ? " (required)" : ""}<textarea name={name} rows={2} minLength={3} maxLength={5000} required={required} defaultValue={current || ""} className={field}/></label>;

  const act = data.actions.find((a) => a.id === editing);
  const people = data.owners.map((o) => ({ value: o.id, label: o.full_name }));
  return <main className="case-record space-y-4">
    {editing === "case" && <RecordForm title="Edit CAPA" onClose={() => setEditing(null)} fields={[{ name: "title", label: "Title", required: true, minLength: 3, maxLength: 200, value: record.title, wide: true }, { name: "description", label: "Description", type: "textarea", required: true, minLength: 3, maxLength: 5000, value: record.description }, { name: "dueDate", label: "Due date", type: "date", value: record.due_date }]}
      save={async (v) => { await sendJson("/api/quality", "POST", { action: "editCase", id: record.id, ...v }); await load(); setNotice("CAPA saved."); }}/>}
    {act && <RecordForm title="Edit action" onClose={() => setEditing(null)} fields={[{ name: "description", label: "Action", type: "textarea", required: true, minLength: 3, maxLength: 2000, value: act.description }, { name: "ownerId", label: "Who does it", type: "select", required: true, value: act.owner_id, options: people }, { name: "dueDate", label: "Due date", type: "date", required: true, value: act.due_date }]}
      save={async (v) => { await sendJson("/api/quality", "POST", { action: "editAction", id: act.id, ...v }); await load(); setNotice("Action saved."); }}/>}
    <Link href={back.href} className="text-sm text-blue-700 underline">{back.text}</Link>
    <header className="case-header">
      {record.product_id && <ProductPhoto productId={record.product_id} name={record.product_name || record.title} size="md"/>}<div className="flex-1"><p>CAPA · {record.id.slice(0, 8).toUpperCase()}</p><h1>{record.title}</h1></div>
      <div className="flex flex-wrap items-center gap-2">
        {record.overdue && <span className="case-pill is-late">Overdue</span>}
        <span className="case-pill">{label(record.status)}</span>
        {manager && record.status !== "closed" && <button type="button" className={secondary} onClick={() => setEditing("case")}>Edit</button>}
      </div>
    </header>
    <StageBar stages={CAPA_STAGES} current={record.status}
      label={`CAPA progress: ${label(record.status)}`}/>
    {error && <p role="alert" className="border border-red-300 bg-red-50 p-3 text-red-800">Showing the last loaded version. {error}</p>}
    {notice && <p role="status" className="border border-emerald-300 bg-emerald-50 p-3 text-emerald-800">{notice}</p>}
    {formError && <p role="alert" className="border border-red-300 bg-red-50 p-3 text-red-800">{formError}</p>}

    <div className={next ? "case-layout" : undefined}>
      <div className="min-w-0 space-y-4">
        <div className="quality-tabs" role="tablist" aria-label="Record sections">
          {tabs.map(([tabId, text]) => <button key={tabId} type="button" role="tab" id={`tab-${tabId}`} aria-controls="case-panel"
            aria-selected={tab === tabId} className={tab === tabId ? "selected" : ""} onClick={() => setTab(tabId)}>{text}</button>)}
        </div>
        <section id="case-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="space-y-4 border border-slate-200 bg-white p-4 sm:p-5">
          {tab === "details" && <>
            <dl className="case-facts">
              <Fact name="Production order">{record.order_number}</Fact>
              <Fact name="Product">{[record.product_name, record.sku].filter(Boolean).join(" · ")}</Fact>
              <Fact name="Owner">{record.owner_name}</Fact>
              <Fact name="Department">{record.department}</Fact>
              <Fact name="Due date">{record.due_date}</Fact>
              <Fact name="Reported by">{record.reporter_name}</Fact>
              <Fact name="Opened">{new Date(record.created_at).toLocaleString()}</Fact>
              {record.closed_at && <Fact name="Closed">{new Date(record.closed_at).toLocaleString()}</Fact>}
            </dl>
            <dl className="case-notes">
              <Fact name="Description">{record.description}</Fact>
              <Fact name="Suspected root cause">{record.suspected_root_cause}</Fact><Fact name="Confirmed root cause">{cause}</Fact>
              <Fact name="Correction">{record.corrective_action}</Fact>
              <Fact name="Prevention">{record.preventive_action}</Fact>
              <Fact name="Effectiveness check">{record.effectiveness}</Fact>
            </dl>
          </>}
          {tab === "actions" && <>
            {!data.actions.length && <p className="text-sm text-slate-600">No actions yet.</p>}
            {data.actions.map((a) => <article key={a.id} className="space-y-2 border border-slate-200 p-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2"><strong>{a.description}</strong>
                <span className={`case-pill${a.overdue ? " is-late" : ""}`}>{a.completed_at ? "Done" : a.overdue ? "Overdue" : "To do"}</span></div>
              <p>{a.owner_name || "No owner"} · Due {a.due_date}{manager && active && !a.completed_at && <> · <button type="button" className="link" onClick={() => setEditing(a.id)}>Edit</button></>}</p>
              {a.completion_note && <p>{a.completion_note}</p>}
              {!a.completed_at && active && (manager || a.owner_id === data.userId) &&
                <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => void submitAction(e, "completeAction", "Action completed.")}>
                  <input type="hidden" name="id" value={a.id}/>
                  <label className="flex-1">What was done?<input name="note" required minLength={3} maxLength={2000} className={field}/></label>
                  <button disabled={busy} className={secondary}>Mark done</button>
                </form>}
            </article>)}
            {manager && active && <form className="grid gap-3 border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2" onSubmit={(e) => void submitAction(e, "addAction", "Action added.")}>
              <h2 className="font-semibold sm:col-span-2">Add an action</h2>
              <input type="hidden" name="id" value={record.id}/>
              <label className="text-sm font-medium sm:col-span-2">Action<input name="description" required minLength={3} maxLength={2000} className={field}/></label>
              <FormSearchSelect label="Action owner" name="ownerId" required options={data.owners.map((o) => ({ value: o.id, label: o.full_name }))}/>
              <label className="text-sm font-medium">Due date<input type="date" name="dueDate" required className={field}/></label>
              <button disabled={busy} className={`${secondary} sm:col-span-2 sm:justify-self-start`}>Add action</button>
            </form>}
          </>}
          {tab === "evidence" && <>
            {(["before", "after"] as const).map((category) => {
              const ids = data.evidence.filter((e) => e.category === category).map((e) => e.id);
              return <div key={category}><h2 className="font-semibold">{label(category)} correction</h2>
                {ids.length ? <ComplaintEvidenceGallery ids={ids}/> : <p className="text-sm text-slate-600">No photos yet.</p>}</div>;
            })}
            {canAddPhoto && <form className="grid gap-3 border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2" onSubmit={(e) => void addPhoto(e)}>
              <label className="text-sm font-medium">Taken<select name="category" className={field}><option value="before">Before correction</option><option value="after">After correction</option></select></label>
              <label className="text-sm font-medium">Photo<input type="file" name="photo" accept="image/jpeg,image/png,image/webp" required className={field}/></label>
              <button disabled={busy} className={`${secondary} sm:col-span-2 sm:justify-self-start`}>{busy ? "Uploading…" : "Add photo"}</button>
            </form>}
          </>}
          {tab === "related" && (!data.related.length
            ? <p className="text-sm text-slate-600">No linked complaints or CAPA records.</p>
            : <ul className="divide-y divide-slate-200">{data.related.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <Link href={`/${r.kind === "capa" ? "quality" : "complaints"}/${r.id}`} className="font-semibold text-blue-700 underline">{r.title}</Link>
              <span>{r.kind === "capa" ? "CAPA" : "Complaint"} · {label(r.status)}</span></li>)}</ul>)}
          {tab === "history" && <ol className="case-history">{data.events?.map((e) => <li key={e.id}>
            <strong>{EVENT_LABELS[e.action] || label(e.action)}</strong><p>{eventDetail(e.details)}</p>
            <small>{e.actor_name || "Unknown user"} · {new Date(e.created_at).toLocaleString()}</small></li>)}
            {!data.events?.length && <li>No history recorded.</li>}</ol>}
        </section>
      </div>

      {next && <form key={`${record.status}-${next}`} className="case-next" onSubmit={(e) => void move(e)}>
        <h2 className="sm:col-span-2">Next step</h2>
        {nextStatuses.length > 1
          ? <label className="block text-sm font-medium sm:col-span-2">Move to<select value={next} onChange={(e) => { setTarget(e.target.value); setFormError(""); setSignError(""); setPassword(""); }} className={field}>
            {nextStatuses.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
          : <p className="text-sm sm:col-span-2">{reopening ? "Reopen this record if the problem comes back." : <>Move to <strong>{label(next)}</strong></>}</p>}
        {needsAssignment && <>
          <FormSearchSelect label={record.owner_name ? `Owner (now ${record.owner_name})` : "Owner"} name="ownerId" required options={data.owners.map((o) => ({ value: o.id, label: o.full_name }))}/>
          <FormSearchSelect label={record.department ? `Department (now ${record.department})` : "Department"} name="departmentId" required options={data.departments.map((d) => ({ value: d.id, label: d.name }))}/>
          <label className="block text-sm font-medium sm:col-span-2">Due date<input type="date" name="dueDate" required defaultValue={record.due_date || ""} className={field}/></label>
        </>}
        {["assigned", "resolved"].includes(next) && area("suspectedRootCause", "Suspected root cause", false, record.suspected_root_cause)}
        {next === "resolved" && <>
          {area("confirmedRootCause", "Confirmed root cause", true, cause)}
          {area("correctiveAction", "Correction", true, record.corrective_action)}
          {area("preventiveAction", "Prevention", true, record.preventive_action)}
        </>}
        {closing && area("effectiveness", "How did you verify it worked?", true)}
        {closing && !blocked && <div className="sm:col-span-2"><SignatureField signerName={data.userName} value={password} onChange={setPassword} error={signError}
          meaning="I verified effectiveness and close this CAPA"/></div>}
        {blocked && <p className="text-sm text-amber-800 sm:col-span-2">{blocked}</p>}
        <button disabled={busy || !!blocked || (closing && !password)} className={`${reopening ? secondary : primary} sm:col-span-2`}>
          {busy ? "Saving…" : closing ? "Sign & close" : moveLabel}</button>
      </form>}
    </div>
  </main>;
}
