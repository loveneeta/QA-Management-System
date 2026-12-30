"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Plus, Ruler, Trash2, Wand2 } from "lucide-react";
import { SearchSelect } from "@/components/SearchSelect";
import { findProducts } from "@/lib/pickers";
import { qcStages, STAGE_NAMES, suggestedChecks } from "@/lib/qc/checklist";

type Item = { name: string; type: "checklist" | "measurement"; unit?: string; nominal?: number; tolerance?: number };
type Version = { id: string; category_id: string; product_id: string | null; stage: string; version: number; reference: string; items: Item[]; created_at: string };
type Product = { id: string; sku: string; name: string; category_id: string | null; category_name?: string | null; length_mm: number | null; width_mm: number | null; height_mm: number | null; tolerance_mm: number | string | null };
type Row = { key: number; name: string; type: Item["type"]; unit: string; nominal: string; tolerance: string };
let next = 0;
const row = (i: Partial<Item> = {}): Row => ({ key: ++next, name: i.name || "", type: i.type || "checklist", unit: i.unit || "", nominal: i.nominal === undefined ? "" : String(i.nominal), tolerance: i.tolerance === undefined ? "" : String(i.tolerance) });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function ChecklistsPage() {
  const [catalog, setCatalog] = useState<{ categories: { id: string; name: string; code: string }[]; versions: Version[] } | null>(null);
  const [category, setCategory] = useState("");
  const [product, setProduct] = useState<Product | null>(null);
  const [stage, setStage] = useState<(typeof qcStages)[number]>("inline");
  const [reference, setReference] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { const r = await fetch("/api/qc/checklist-templates", { cache: "no-store" }), d = await r.json(); if (!r.ok) throw new Error(d.error || "Checklists could not be loaded."); setCatalog(d); }, []);
  const openProduct = useCallback(async (id: string) => { if (!id) { setProduct(null); return; } const d = await (await fetch(`/api/products?id=${id}`)).json(), p = d.products?.[0] as Product | undefined; if (p) { setProduct(p); if (p.category_id) setCategory(p.category_id); } }, []);
  useEffect(() => { load().catch((e) => setError(message(e))); const q = new URLSearchParams(window.location.search), s = q.get("stage"); if (s && (qcStages as readonly string[]).includes(s)) setStage(s as "inline"); if (q.get("product")) void openProduct(q.get("product")!); }, [load, openProduct]);

  // Versions arrive newest first, so the first match is the one in use.
  const inUse = useCallback((c: string, p: string | null, s: string) => catalog?.versions.filter((v) => v.category_id === c && v.product_id === p && v.stage === s).sort((a, b) => b.version - a.version)[0], [catalog]);
  const own = product ? inUse(category, product.id, stage) : undefined, shared = category ? inUse(category, null, stage) : undefined, current = product ? own : shared, base = current || shared;
  const fill = useCallback((v?: Version) => { setRows(v ? v.items.map(row) : []); setReference(v?.reference || ""); }, []);
  useEffect(() => { fill(base); setNotice(""); setError(""); }, [base?.id, category, product?.id, stage]); // eslint-disable-line react-hooks/exhaustive-deps
  const categoryName = catalog?.categories.find((c) => c.id === category)?.name || "", target = product ? `${product.name} (${product.sku})` : categoryName;
  const history = useMemo(() => (catalog?.versions || []).filter((v) => v.category_id === category && v.product_id === (product?.id || null) && v.stage === stage).sort((a, b) => b.version - a.version), [catalog, category, product, stage]);

  const change = (key: number, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const move = (n: number, by: number) => setRows((all) => { const list = [...all]; [list[n], list[n + by]] = [list[n + by], list[n]]; return list; });
  const add = (items: Partial<Item>[]) => setRows((all) => [...all.filter((r) => r.name), ...items.filter((i) => !all.some((r) => r.name.toLowerCase() === i.name?.toLowerCase())).map(row)]);
  const sizes = product ? ([["Length", product.length_mm], ["Width", product.width_mm], ["Height", product.height_mm]] as const).filter(([, v]) => v).map(([name, v]) => ({ name, type: "measurement" as const, unit: "mm", nominal: Number(v), ...(product.tolerance_mm ? { tolerance: Number(product.tolerance_mm) } : {}) })) : [];
  // Lets a manager read and approve the suggested lists of a category together, instead of one stage at a time.
  const [review, setReview] = useState<{ id: string; name: string } | null>(null);
  const uncovered = (id: string) => (["inline", "midline", "final"] as const).filter((st) => !inUse(id, null, st));
  async function approveAll() {
    if (!review) return; setBusy(true); setError(""); setNotice("");
    try {
      for (const st of uncovered(review.id)) {
        const r = await fetch("/api/qc/checklist-templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ categoryId: review.id, stage: st, reference: reference.trim(), items: suggestedChecks(review.name, st).map((name) => ({ name, type: "checklist" })) }) });
        if (!r.ok) throw new Error((await r.json()).error || "The checklist was not saved.");
      }
      setNotice(`${review.name} now has approved lists. New inspections use them.`); setReview(null); setReference("");
    } catch (x) { setError(message(x)); } finally { await load().catch(() => {}); setBusy(false); }
  }
  async function save(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const r = await fetch("/api/qc/checklist-templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ categoryId: category, productId: product?.id, stage, reference, items: rows.map((i) => ({ name: i.name, type: i.type, ...(i.type === "measurement" ? { unit: i.unit || undefined, nominal: i.nominal === "" ? undefined : Number(i.nominal), tolerance: i.tolerance === "" ? undefined : Number(i.tolerance) } : {}) })) }) });
      const d = await r.json(); if (!r.ok) throw new Error(d.error || "The checklist was not saved."); await load(); setNotice(`Version ${d.version} saved. New ${STAGE_NAMES[stage].toLowerCase()} inspections of ${target} use it from now on.`);
    } catch (x) { setError(message(x)); } finally { setBusy(false); }
  }

  if (!catalog) return <main>{error ? <p role="alert" className="alert is-error">{error}</p> : <p role="status">Loading checklists…</p>}</main>;
  return <main className="space-y-5"><header className="page-head"><div><h1>Product checklists</h1><p>What inspectors check on each product. A product&apos;s own list is used first, then its category&apos;s list.</p></div><div className="actions"><Link className="btn" href="/qc/config">Photos and tests</Link></div></header>
    <section className="panel form-grid"><SearchSelect label="Category" value={category} onChange={(v) => { setCategory(v); setProduct(null); }} options={catalog.categories.map((c) => ({ value: c.id, label: c.name, keywords: c.code }))}/>
      <SearchSelect key={category} label="Only for one product (optional)" value={product?.id || ""} onChange={(v) => void openProduct(v)} options={product ? [{ value: product.id, label: `${product.sku} · ${product.name}` }] : []} load={(q) => findProducts(q, category || undefined)}/></section>
    {product && !product.category_id && <p className="alert is-warn">{product.name} has no category. Give it one under Products first, then set its checklist.</p>}
    {!category ? <section className="panel"><h2 className="panel-title">Which categories are covered</h2><p className="hint">Without an approved list, inspectors get suggested checks for that kind of product.</p>
      {error && <p role="alert" className="alert is-error">{error}</p>}{notice && <p role="status" className="alert is-ok">{notice}</p>}
      {review && <form className="alert space-y-3 my-3" onSubmit={(e) => { e.preventDefault(); void approveAll(); }}><h3 className="panel-title">Approve lists for {review.name}</h3><p>Read them first. To change a check, open the category instead.</p>
        {uncovered(review.id).map((st) => <div key={st}><strong>{STAGE_NAMES[st]}</strong><ul className="list-disc pl-5">{suggestedChecks(review.name, st).map((name) => <li key={name}>{name}</li>)}</ul></div>)}
        <label className="field">Based on which drawing, sample or specification?<input required minLength={2} maxLength={300} value={reference} placeholder="Approved sample, 12 March" onChange={(e) => setReference(e.target.value)}/></label>
        <div className="actions"><button className="btn is-primary" disabled={busy}>{busy ? "Saving…" : `Approve ${uncovered(review.id).length} lists`}</button><button type="button" className="btn" onClick={() => setReview(null)}>Cancel</button></div></form>}
      <div className="overflow-x-auto"><table data-mobile-cards="compact" className="coverage"><thead><tr><th scope="col">Category</th>{qcStages.map((s) => <th key={s} scope="col">{STAGE_NAMES[s]}</th>)}<th scope="col">Approve</th></tr></thead><tbody>{catalog.categories.map((c) => <tr key={c.id}><th scope="row"><button type="button" className="link" onClick={() => setCategory(c.id)}>{c.name}</button></th>{qcStages.map((s) => { const v = inUse(c.id, null, s); return <td key={s} data-label={STAGE_NAMES[s]}>{v ? <span className="pill is-ok">{v.items.length} checks</span> : <span className="hint">Suggested</span>}</td>; })}<td data-label="Approve">{uncovered(c.id).length ? <button type="button" className="btn" onClick={() => { setNotice(""); setReference(""); setReview({ id: c.id, name: c.name }); }}>Read and approve</button> : <span className="pill is-ok">Done</span>}</td></tr>)}</tbody></table></div></section>
    : <><nav className="tabs" aria-label="Inspection stage">{qcStages.map((s) => <button key={s} type="button" aria-current={stage === s ? "page" : undefined} onClick={() => setStage(s)}>{STAGE_NAMES[s]}</button>)}</nav>
      <form className="panel space-y-4" onSubmit={(e) => void save(e)}><div className="panel-head"><div><h2 className="panel-title">{target}, {STAGE_NAMES[stage].toLowerCase()}</h2><p className="hint">{current ? `Version ${current.version} is in use. Saving makes version ${current.version + 1}; finished inspections keep the version they used.` : product && shared ? `This product uses the ${categoryName} list. Saving gives it its own.` : "No approved list yet. Start from the suggested checks and change them to suit."}</p></div>
          <div className="actions"><button type="button" className="btn" onClick={() => add(suggestedChecks(`${product?.name || ""} ${categoryName}`, stage).map((name) => ({ name })))}><Wand2 size={16}/>Add suggested</button>{sizes.length > 0 && <button type="button" className="btn" onClick={() => add(sizes)}><Ruler size={16}/>Add its sizes</button>}</div></div>
        {error && <p role="alert" className="alert is-error">{error}</p>}{notice && <p role="status" className="alert is-ok">{notice}</p>}
        <ol className="check-editor">{rows.map((r, n) => <li key={r.key}><span className="check-no">{n + 1}</span><div className="check-fields"><input aria-label={`Check ${n + 1}`} required minLength={2} maxLength={220} value={r.name} placeholder="What to check" onChange={(e) => change(r.key, { name: e.target.value })}/>
            <select aria-label={`How check ${n + 1} is done`} value={r.type} onChange={(e) => change(r.key, { type: e.target.value as Row["type"], unit: e.target.value === "measurement" ? r.unit || "mm" : "" })}><option value="checklist">Look or try</option><option value="measurement">Measure</option></select>
            {r.type === "measurement" && <><input aria-label="Target" type="number" step="any" value={r.nominal} placeholder="Target" onChange={(e) => change(r.key, { nominal: e.target.value })}/><input aria-label="Allowed difference" type="number" min="0" step="any" value={r.tolerance} placeholder="±" onChange={(e) => change(r.key, { tolerance: e.target.value })}/><input aria-label="Unit" required maxLength={20} value={r.unit} placeholder="Unit" onChange={(e) => change(r.key, { unit: e.target.value })}/></>}</div>
          <span className="row-actions"><button type="button" className="icon-btn" aria-label={`Move check ${n + 1} up`} disabled={!n} onClick={() => move(n, -1)}><ArrowUp size={16}/></button><button type="button" className="icon-btn" aria-label={`Move check ${n + 1} down`} disabled={n === rows.length - 1} onClick={() => move(n, 1)}><ArrowDown size={16}/></button><button type="button" className="icon-btn" aria-label={`Remove check ${n + 1}`} onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}><Trash2 size={16}/></button></span></li>)}</ol>
        {!rows.length && <p className="alert">No checks yet.</p>}
        <button type="button" className="btn" disabled={rows.length >= 50} onClick={() => setRows((all) => [...all, row()])}><Plus size={16}/>Add a check</button>
        <label className="field">Based on which drawing, sample or specification?<input required minLength={2} maxLength={300} value={reference} placeholder="Approved sample, 12 March" onChange={(e) => setReference(e.target.value)}/></label>
        <div className="actions"><button className="btn is-primary" disabled={busy || !rows.length || (!!product && !product.category_id)}>{busy ? "Saving…" : "Approve and save"}</button><button type="button" className="btn" onClick={() => fill(base)}>Undo changes</button><button type="button" className="btn" onClick={() => { setCategory(""); setProduct(null); }}>All categories</button></div></form>
      {history.length > 1 && <details className="panel"><summary>Earlier versions</summary><ul className="record-list mt-3">{history.slice(1).map((v) => <li key={v.id} className="record-row"><span><strong>Version {v.version}</strong><small>{v.reference}, {v.items.length} checks, {new Date(v.created_at).toLocaleDateString()}</small></span><button type="button" className="btn" onClick={() => { fill(v); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Use as a start</button></li>)}</ul></details>}</>}
  </main>;
}
