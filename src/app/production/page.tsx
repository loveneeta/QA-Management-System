"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { ProductPhoto } from "@/components/ProductPhoto";
import { RecordForm, sendJson } from "@/components/RecordForm";

type Line = { id: string; product_id: string; product_name: string; sku: string; order_number: string; batch_number: string | null; ordered_quantity: number; made: number; today: number; last_date: string | null; days: number; order_status: string; status: string };
type Log = { id: string; order_item_id: string; date: string; quantity: number; notes: string | null; by: string | null };
type Data = { lines: Line[]; logs: Log[]; days: { date: string; quantity: number }[]; canLog: boolean };
const n = (v: number) => v.toLocaleString("en-IN"), today = () => new Date().toLocaleDateString("en-CA");
const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });
export default function ProductionPage() {
  const [data, setData] = useState<Data | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState<{ line: Line; log?: Log } | null>(null);
  const load = useCallback(async (signal?: AbortSignal) => { try { const r = await fetch(`/api/production?${new URLSearchParams({ q: search })}`, { signal, cache: "no-store" }), d = await r.json(); if (!r.ok) throw new Error(d.error); setData(d); setError(""); } catch (e) { if (!signal?.aborted) setError(e instanceof Error ? e.message : String(e)); } }, [search]);
  useEffect(() => { const c = new AbortController(), t = setTimeout(() => void load(c.signal), search ? 250 : 0); return () => { clearTimeout(t); c.abort(); }; }, [load, search]);
  const most = Math.max(1, ...(data?.days || []).map((d) => d.quantity));
  return <main className="space-y-5"><header className="page-head"><div><h1>Daily production</h1><p>How many pieces were made each day. Midline QC uses these numbers instead of a guess.</p></div></header>
    {error && <p role="alert" className="alert is-warn">{error}</p>}{notice && <p role="status" className="alert is-ok">{notice}</p>}
    {data && data.days.length > 0 && <section className="panel" aria-label="Pieces made in the last 14 days"><h2 className="panel-title">Last 14 days</h2><ul className="day-bars">{data.days.map((d) => <li key={d.date}><strong>{n(d.quantity)}</strong><i style={{ height: `${Math.max(4, (d.quantity / most) * 90)}px` }} aria-hidden="true"/><span>{day(d.date)}</span></li>)}</ul></section>}
    {data && <input type="search" className="search" aria-label="Search lines" placeholder="Search order, product or lot" value={search} onChange={(e) => setSearch(e.target.value)}/>}
    {!data ? !error && <p role="status">Loading…</p> : !data.lines.length ? <p className="alert">{search ? "Nothing matches." : "No open orders."}</p> : <ul className="record-list">{data.lines.map((l) => { const share = Math.min(100, Math.round((l.made / l.ordered_quantity) * 100)), logs = data.logs.filter((x) => x.order_item_id === l.id), held = l.status === "pending_inline_qc" || l.order_status === "on_hold";
      return <li key={l.id} className="record-row is-top"><ProductPhoto productId={l.product_id} name="" decorative size="sm"/><span className="flex-1 min-w-0"><strong>{l.product_name}</strong><small>{[l.order_number, l.batch_number, l.sku].filter(Boolean).join(" · ")}</small><span className="progress" aria-hidden="true"><i style={{ width: `${share}%` }}/></span><small>{n(l.made)} of {n(l.ordered_quantity)} made, {share}%{l.today ? `, ${n(l.today)} today` : ""}{held ? `. ${l.order_status === "on_hold" ? "Order on hold" : "Waiting for Inline QC"}` : ""}</small>
        {logs.length > 0 && <details><summary>{logs.length} {logs.length === 1 ? "entry" : "entries"}</summary><ul className="log-lines">{logs.map((x) => <li key={x.id}><span>{day(x.date)}: <strong>{n(x.quantity)}</strong>{x.notes ? `, ${x.notes}` : ""} <small>{x.by}</small></span>{data.canLog && <span className="row-actions"><button type="button" className="link" onClick={() => setOpen({ line: l, log: x })}>Edit</button><button type="button" className="link" onClick={() => { if (window.confirm(`Remove ${n(x.quantity)} pieces logged on ${day(x.date)}?`)) sendJson(`/api/production/${x.id}`, "DELETE", {}).then(() => load()).catch((e) => setError(e.message)); }}>Remove</button></span>}</li>)}</ul></details>}</span>
        {data.canLog && l.made < l.ordered_quantity + 1 && <button type="button" className="btn" disabled={held} onClick={() => { setNotice(""); setOpen({ line: l }); }}><Plus size={16}/>Log pieces</button>}</li>; })}</ul>}
    {open && <RecordForm title={`${open.log ? "Edit entry" : "Log pieces made"}, ${open.line.product_name}`} onClose={() => setOpen(null)} fields={[{ name: "date", label: "Date", type: "date", required: true, max: today(), value: open.log?.date || today() }, { name: "quantity", label: "Pieces made", type: "number", required: true, min: 1, value: open.log?.quantity }, { name: "notes", label: "Note (optional)", maxLength: 500, value: open.log?.notes, wide: true }]}
      save={async (v) => { if (open.log) await sendJson(`/api/production/${open.log.id}`, "PATCH", v); else await sendJson("/api/production", "POST", { orderItemId: open.line.id, ...v }); await load(); setNotice("Saved."); }}/>}
  </main>;
}
