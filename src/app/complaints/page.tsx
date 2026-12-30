"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { ComplaintBoard, ComplaintList, type ComplaintCard } from "@/components/ComplaintBoard";
import { ComplaintForm } from "@/components/ComplaintForm";
import type { OrderProduct } from "@/components/OrderProductPicker";
import { useOpenNew } from "@/lib/use-open-new";

type Listing = { cases: ComplaintCard[]; seesAll: boolean; canReport: boolean };
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function ComplaintsPage() {
  const [data, setData] = useState<Listing | null>(null);
  const [types, setTypes] = useState<{ code: string; label: string }[]>([]);
  const [search, setSearch] = useState("");
  const [view, setView] = useState<"board" | "list">("board");
  const [reporting, setReporting] = useState(false);
  const [prefill, setPrefill] = useState<OrderProduct | null>(null);
  const [error, setError] = useState("");
  useOpenNew("new_complaint", () => setReporting(true));

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`/api/complaints?${new URLSearchParams({ view: "board", search })}`, { signal, cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Complaints could not be loaded.");
      setData(body); setError("");
    } catch (e) { if (!signal?.aborted) setError(message(e)); }
  }, [search]);
  useEffect(() => { const c = new AbortController(), t = setTimeout(() => void load(c.signal), search ? 250 : 0); return () => { clearTimeout(t); c.abort(); }; }, [load, search]);
  useEffect(() => { fetch("/api/complaints?page=1").then(async (r) => { if (r.ok) setTypes((await r.json()).taxonomy || []); }).catch(() => {}); }, []);
  useEffect(() => {
    const url = new URL(window.location.href), token = url.searchParams.get("ticket");
    if (!token) return;
    // Opened from a product's QR code: the order and product are already known.
    fetch(`/api/complaints/qr?token=${encodeURIComponent(token)}`).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); setPrefill({ order: d.order, sku: d.sku }); setReporting(true); }).catch((e) => setError(message(e)));
    url.searchParams.delete("ticket"); window.history.replaceState(window.history.state, "", url);
  }, []);
  const cases = data?.cases || [];
  const toFix = cases.filter((c) => c.mine_to_fix && ["assigned", "in_progress"].includes(c.status));
  const nothing = search ? "Nothing matches your search." : "No complaints yet.";
  return <main className="space-y-5">
    <header className="page-head"><div><h1>Complaints</h1><p>{data && !data.seesAll ? "Report a problem with a product and follow it until it is fixed." : "Problems people reported, from first photo to checked fix."}</p></div>
      <div className="actions">
                {data?.canReport && <button type="button" className="btn is-primary" onClick={() => setReporting(true)}><Plus size={17}/>Report a problem</button>}</div></header>
    {error && <p role="alert" className="alert is-error">{error} <button type="button" className="btn" onClick={() => void load()}>Try again</button></p>}
    <div className="toolbar"><input type="search" className="search" aria-label="Search complaints" placeholder="Search product, order or reference" value={search} onChange={(e) => setSearch(e.target.value)}/>
      {data?.seesAll && <div className="segmented" role="group" aria-label="Show as">{(["board", "list"] as const).map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>{v === "board" ? "Board" : "List"}</button>)}</div>}</div>
    {!data && !error && <p role="status">Loading complaints…</p>}
    {data?.seesAll && (view === "board" ? <ComplaintBoard cards={cases}/> : <ComplaintList cards={[...cases].sort((a, b) => b.created_at.localeCompare(a.created_at))} empty={nothing}/>)}
    {data?.seesAll && cases.some((c) => cases.filter((x) => x.status === c.status).length < c.status_total) && <p className="hint">Only the 30 most recent in each step are shown. Search to find older ones.</p>}
    {data && !data.seesAll && <>
      {toFix.length > 0 && <section className="space-y-2"><h2 className="panel-title">For you to fix</h2><ComplaintList cards={toFix} empty=""/></section>}
      <section className="space-y-2"><h2 className="panel-title">{toFix.length ? "Others you are part of" : "Your reports"}</h2><ComplaintList cards={cases.filter((c) => !toFix.includes(c))} empty={search ? nothing : "You have not reported anything yet."}/></section></>}
    {reporting && data?.canReport && <ComplaintForm types={types} prefill={prefill} onSent={() => void load()} onClose={() => { setReporting(false); setPrefill(null); }}/>}
  </main>;
}
