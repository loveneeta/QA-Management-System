"use client";

import { useCallback, useEffect, useState } from "react";

type Entry = { id: string; action: string; entity_type: string; changes: Record<string, unknown> | null; created_at: string; actor_role: string | null; full_name: string | null };
const words = (s: string) => { const t = s.replaceAll("_", " ").toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const value = (v: unknown): string => (v === null || v === undefined || v === "" ? "empty" : typeof v === "object" ? JSON.stringify(v) : String(v));
const label = (k: string) => words(k.replace(/([A-Z])/g, " $1"));

export default function ActivityPage() {
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [more, setMore] = useState(false);
  const [filter, setFilter] = useState({ q: "", from: "", to: "" });
  const [error, setError] = useState("");
  const load = useCallback(async (offset: number, signal?: AbortSignal) => {
    try { const r = await fetch(`/api/audit?${new URLSearchParams({ ...filter, offset: String(offset) })}`, { signal, cache: "no-store" }), d = await r.json(); if (!r.ok) throw new Error(d.error || "The log could not be loaded."); setRows((all) => (offset ? [...(all || []), ...d.entries] : d.entries)); setMore(d.hasMore); setError(""); }
    catch (e) { if (!signal?.aborted) setError(e instanceof Error ? e.message : String(e)); }
  }, [filter]);
  useEffect(() => { const c = new AbortController(), t = setTimeout(() => void load(0, c.signal), 250); return () => { clearTimeout(t); c.abort(); }; }, [load]);
  return <main className="space-y-5"><header className="page-head"><div><h1>Activity log</h1><p>Who changed what, and when. Entries cannot be edited or deleted.</p></div></header>
    <div className="toolbar"><input type="search" className="search" aria-label="Search the log" placeholder="Search person, action or number" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })}/>
      <label className="field is-inline">From<input type="date" value={filter.from} onChange={(e) => setFilter({ ...filter, from: e.target.value })}/></label><label className="field is-inline">To<input type="date" value={filter.to} onChange={(e) => setFilter({ ...filter, to: e.target.value })}/></label></div>
    {error && <p role="alert" className="alert is-error">{error}</p>}
    {!rows ? !error && <p role="status">Loading…</p> : !rows.length ? <p className="alert">Nothing recorded for this search.</p> : <ul className="record-list">{rows.map((r) => <li key={r.id} className="record-row is-top"><span className="flex-1 min-w-0"><strong>{words(r.action)}</strong><small>{r.full_name || "System"}{r.actor_role ? `, ${words(r.actor_role)}` : ""}</small>
      {!!r.changes && Object.keys(r.changes).length > 0 && <details><summary>What changed</summary><dl className="change-list">{Object.entries(r.changes).map(([k, v]) => <div key={k}><dt>{label(k)}</dt><dd>{value(v)}</dd></div>)}</dl></details>}</span>
      <time className="hint" dateTime={r.created_at}>{new Date(r.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time></li>)}</ul>}
    {more && <div className="list-more"><button type="button" className="btn" onClick={() => void load(rows!.length)}>Show more</button></div>}
  </main>;
}
