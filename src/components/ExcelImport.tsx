"use client";

import Link from "next/link";
import { useState } from "react";
import { FileSpreadsheet } from "lucide-react";
import { Dialog } from "@/components/Dialog";
import { ResetLinkButton } from "@/components/ResetLinkButton";

type Row = { row: number; key: string; title: string; detail: string; status: "ready" | "skip" | "error"; note?: string; id?: string };
type Choose = { stage: string; label: string; value: string; people: { id: string; name: string }[] };
type Result = { rows: Row[]; saved: number; counts: { ready: number; skip: number; errors: number }; choose?: Choose[] };
const KIND = {
  staff: { url: "/api/users/import", title: "Import staff from Excel", one: "person", many: "people", file: "staff-import.xlsx", help: "Fill one person per row. No passwords are needed: after the import you give each person a link to choose their own." },
  customers: { url: "/api/customers/import", title: "Import customers from Excel", one: "customer", many: "customers", file: "customers-import.xlsx", help: "Fill one customer per row. Only the name is needed." },
  orders: { url: "/api/orders/import", title: "Import orders from Excel", one: "order", many: "orders", file: "orders-import.xlsx", help: "Fill one product per row. For an order with several products, repeat its order number. Customers and products must be in the app already." },
};
const rank = (r: Row) => (r.status === "error" ? 0 : r.status === "ready" ? 1 : 2);

/** Button and window for one kind of import: get the template, choose the file, look at the preview, confirm. */
export function ExcelImport({ kind, onSaved }: { kind: keyof typeof KIND; onSaved: () => void }) {
  const k = KIND[kind], [open, setOpen] = useState(false), [file, setFile] = useState<File | null>(null), [result, setResult] = useState<Result | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(""), [people, setPeople] = useState<Record<string, string>>({});
  const saved = !!result?.saved, words = (n: number) => `${n} ${n === 1 ? k.one : k.many}`;
  function close() { setOpen(false); setFile(null); setResult(null); setError(""); setPeople({}); }
  async function template() {
    setError("");
    try { const r = await fetch(k.url); if (!r.ok) throw new Error(); const url = URL.createObjectURL(await r.blob()), a = document.createElement("a"); a.href = url; a.download = k.file; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); } catch { setError("The template could not be downloaded. Try again."); }
  }
  async function send(commit: boolean, chosen = people, chosenFile = file) {
    if (!chosenFile) return; setBusy(true); setError("");
    try {
      const form = new FormData(); form.set("file", chosenFile); form.set("people", JSON.stringify(Object.fromEntries(Object.entries(chosen).filter(([, v]) => v)))); if (commit) form.set("commit", "true");
      const r = await fetch(k.url, { method: "POST", body: form }), d = await r.json(); if (!r.ok) throw new Error(d.error); setResult(d); if (commit) { if (d.saved) onSaved(); else setError("Nothing was saved. Look at the problems below."); }
    } catch (e) { setError(e instanceof Error && e.message ? e.message : "This did not work. Choose the file again and retry."); } finally { setBusy(false); }
  }
  return <><button type="button" className="btn" onClick={() => setOpen(true)}><FileSpreadsheet size={16} aria-hidden="true"/>Import from Excel</button>
    {open && <Dialog title={saved ? `${words(result!.saved)} added` : k.title} onClose={close} wide><div className="space-y-4">
      {!saved && <><p>{k.help}</p><div className="actions"><button type="button" className="btn" onClick={() => void template()}>1. Download the template</button></div>
        <label className="field">2. Choose your filled file<input type="file" accept=".xlsx" disabled={busy} onChange={(e) => { const f = e.target.files?.[0] || null; setFile(f); setResult(null); if (f) void send(false, people, f); }}/></label></>}
      {error && <p role="alert" className="alert is-error">{error}</p>}{busy && <p role="status">{saved ? "Saving…" : "Reading the file…"}</p>}
      {result && !saved && <>
        {!!result.choose?.length && <fieldset className="panel"><legend>Who does each stage, where the sheet does not say</legend><div className="form-grid">{result.choose.map((c) => <label key={c.stage} className="field">{c.label}<select value={people[c.stage] || c.value} disabled={busy} onChange={(e) => { const next = { ...people, [c.stage]: e.target.value }; setPeople(next); void send(false, next); }}><option value="">{c.people.length ? "Choose a person" : "Nobody has this role yet"}</option>{c.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>)}</div></fieldset>}
        <p role="status"><strong>{words(result.counts.ready)} ready</strong>{!!result.counts.skip && `, ${result.counts.skip} already here`}{!!result.counts.errors && `, ${result.counts.errors} ${result.counts.errors === 1 ? "problem" : "problems"}`}</p>
        {!!result.counts.errors && <p className="alert is-warn">{result.choose?.some((c) => !c.value && c.people.length) ? "First choose the people above." : "Nothing can be saved until the problems are corrected. Change them in Excel, save, and choose the file again."}</p>}</>}
      {saved && kind === "staff" && <p>Give each person their own link. It works once, for one hour, so make it when they are ready to use it. You can also do this later on this page.</p>}
      {result && <ul className="import-list">{[...result.rows].filter((r) => !saved || r.id).sort((a, b) => rank(a) - rank(b) || a.row - b.row).map((r) => <li key={r.row} className={`is-${r.status}`}><div><strong>{r.key}</strong>{r.title && r.title !== r.key && <span>{r.title}</span>}{r.detail && <small>{r.detail}</small>}{r.note && <small className="import-note">{r.status === "error" ? `Row ${r.row}: ` : ""}{r.note}</small>}</div>
        {saved && r.id && kind !== "customers" && (kind === "staff" ? <ResetLinkButton id={r.id} name={r.title}/> : <Link className="btn" href={`/orders?order=${r.id}`}>Open</Link>)}</li>)}</ul>}
      <div className="actions">{!saved && <button type="button" className="btn is-primary" disabled={busy || !result?.counts.ready || !!result.counts.errors} onClick={() => void send(true)}>Add {result?.counts.ready ? words(result.counts.ready) : k.many}</button>}<button type="button" className="btn" onClick={close}>{saved ? "Done" : "Cancel"}</button></div>
    </div></Dialog>}</>;
}
