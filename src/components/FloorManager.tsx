"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { STARTER_FLOORS } from "@/lib/setup/floors";

type Department = { id: string; name: string; code: string; description?: string | null; floor_id?: string | null };
type Floor = { id: string; name: string; code: string; description: string | null; status?: string; people?: string[]; open_inspections?: number;
  departments?: Department[] };
const field = "w-full min-h-11 rounded-lg border border-qa-border bg-white px-3 py-2";

export function FloorManager({ floors, canManage, refresh }: {
  floors: Floor[]; canManage: boolean; refresh: () => Promise<void>;
}) {
  const [mode, setMode] = useState<"floor" | "department" | null>(null);
  const [editing, setEditing] = useState<Department | null>(null);
  const [editingFloor, setEditingFloor] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unassigned, setUnassigned] = useState<Department[]>([]);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState("");
  const missing = STARTER_FLOORS.filter((s) => !floors.some((f) => f.code === s.code)), [starting, setStarting] = useState(false), [skip, setSkip] = useState<string[]>([]);
  const active = floors.filter((f) => f.status !== "inactive"), chosen = missing.filter((s) => !skip.includes(s.code));
  async function send(url: string, method: string, body: object) {
    setBusy(true); setError("");
    try { const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), d = await r.json(); if (!r.ok) throw new Error(d.error || "Could not save."); await refresh(); setRevision((v) => v + 1); setStarting(false); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save."); } finally { setBusy(false); }
  }
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/departments",{signal:controller.signal}).then(async r=>{
      const data=await r.json();
      if(!r.ok) throw new Error(data.error||"Could not load departments.");
      setUnassigned((data.departments||[]).filter((d:Department)=>!d.floor_id));
      setLoadError("");
    }).catch(e=>{if(!controller.signal.aborted)setLoadError(String(e));});
    return ()=>controller.abort();
  },[revision]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!mode || busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try {
      const endpoint=mode === "floor" ? "/api/floors" : "/api/departments";
      const response = await fetch(editing ? endpoint+"/"+editing.id : endpoint, {
        method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: form.get("name"), code: form.get("code"),
          description: form.get("description") || undefined,
          ...(mode === "department" ? { floorId: form.get("floorId") } : {}) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save.");
      await refresh(); setRevision(v=>v+1); setMode(null); setEditing(null);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save."); }
    finally { setBusy(false); }
  }
  return <div className="space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-2xl font-bold">Factory floors</h1>
        <p className="mt-1 text-sm text-qa-muted">Inspections are tagged with a floor. Supervisors see the work on their own floors.</p></div>
      {canManage && <div className="flex flex-wrap gap-2">
        <button className="rounded-lg bg-qa-navy px-4 py-2 text-white" onClick={()=>{setError("");setEditing(null);setMode("floor");}}>Add floor</button>
        <button disabled={!active.length} className="rounded-lg border bg-white px-4 py-2 disabled:opacity-50" onClick={()=>{setError("");setEditing(null);setEditingFloor("");setMode("department");}}>Add department</button>
        {!!missing.length && !!floors.length && <button className="rounded-lg border bg-white px-4 py-2" onClick={() => { setError(""); setStarting(!starting); }}>Add usual floors</button>}
      </div>}
    </header>
    {canManage && !!missing.length && (starting || !floors.length) && <section className="panel space-y-3"><div><h2 className="panel-title">Start with the usual floors</h2><p className="hint">Untick what you do not have. You can rename them, or switch them off, at any time.</p></div>
      <div className="grid gap-2 sm:grid-cols-2">{missing.map((s) => <label key={s.code} className="check-row"><input type="checkbox" checked={!skip.includes(s.code)} onChange={(e) => setSkip((all) => (e.target.checked ? all.filter((c) => c !== s.code) : [...all, s.code]))}/><span><strong>{s.name}</strong><br/><small className="hint">{s.departments.map(([, name]) => name).join(", ")}</small></span></label>)}</div>
      <div className="actions"><button type="button" className="btn is-primary" disabled={busy || !chosen.length} onClick={() => void send("/api/floors/starter", "POST", { codes: chosen.map((s) => s.code) })}>{busy ? "Adding…" : `Add ${chosen.length} ${chosen.length === 1 ? "floor" : "floors"}`}</button></div></section>}
    {error && !mode && <p role="alert" className="alert is-error">{error}</p>}
    {mode && <form key={mode+":"+(editing?.id||"new")} onSubmit={save} className="grid gap-3 rounded-xl border bg-white p-4 sm:grid-cols-2 sm:p-6">
      <h2 className="font-semibold sm:col-span-2">{editing?"Edit":"Add"} {mode}</h2>
      <label>Name<input name="name" defaultValue={editing?.name||""} required minLength={2} maxLength={100} className={field}/></label>
      <label>Code<input name="code" defaultValue={editing?.code||""} required minLength={2} maxLength={50} className={field}/></label>
      {mode === "department" && <label>Floor<select name="floorId" defaultValue={editingFloor} required className={field}>
        <option value="">Choose a floor</option>{active.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>}
      <label className="sm:col-span-2">Description (optional)<textarea name="description" defaultValue={editing?.description||""} maxLength={500} className={field}/></label>
      {error && <p role="alert" className="text-red-700 sm:col-span-2">{error}</p>}
      <div className="flex gap-2"><button disabled={busy} className="rounded-lg bg-qa-navy px-4 py-2 text-white">{busy?"Saving…":"Save"}</button>
        <button type="button" className="rounded-lg border px-4 py-2" onClick={()=>setMode(null)}>Cancel</button></div>
    </form>}
    <div className="grid gap-3 md:grid-cols-2">{floors.map(f=><article key={f.id} className="rounded-xl border bg-white p-5">
      <h2 className="font-semibold">{f.name} <span className="text-sm text-qa-muted">· {f.code}</span>{f.status === "inactive" && <span className="pill ml-2">Switched off</span>}</h2>
      {f.description && <p className="mt-1 text-sm text-qa-muted">{f.description}</p>}
      <p className="floor-facts"><span>{f.people?.length ? f.people.join(", ") : <>Nobody assigned. <Link className="link" href="/team">Choose people</Link></>}</span>{!!f.open_inspections && <span>{f.open_inspections} open {f.open_inspections === 1 ? "inspection" : "inspections"}</span>}</p>
      {canManage&&<button type="button" className="mt-2 border px-3 py-1 text-sm" onClick={()=>{
        setError("");setEditing(f);setMode("floor");}}>Edit floor</button>}
      {canManage && <button type="button" className="ml-2 mt-2 border px-3 py-1 text-sm" disabled={busy} onClick={() => void send(`/api/floors/${f.id}`, "PATCH", { name: f.name, code: f.code, description: f.description || undefined, status: f.status === "inactive" ? "active" : "inactive" })}>{f.status === "inactive" ? "Switch on" : "Switch off"}</button>}
      <p className="mt-3 text-xs font-semibold uppercase text-qa-muted">Departments</p>
      <div className="mt-1 space-y-2 text-sm">{f.departments?.map(d=><div key={d.id} className="flex items-center justify-between gap-2">
        <span>{d.name} · {d.code}</span>{canManage&&<button type="button" className="border px-3 py-1" onClick={()=>{
          setError("");setEditing(d);setEditingFloor(f.id);setMode("department");}}>Edit</button>}
      </div>)}{!f.departments?.length&&"None added"}</div>
    </article>)}</div>
    {!floors.length && !canManage && <p className="rounded-xl border bg-white p-5">No floors have been added.</p>}
    {loadError&&<p role="alert" className="text-red-700">{loadError} <button className="underline" onClick={()=>setRevision(v=>v+1)}>Retry</button></p>}
    {!!unassigned.length&&<section className="border bg-white p-4 space-y-2">
      <h2 className="font-semibold">Departments without a floor</h2>
      {unassigned.map(d=><div key={d.id} className="flex items-center justify-between gap-2">
        <span>{d.name} · {d.code}</span>{canManage&&<button className="border px-3 py-1" disabled={!floors.length}
          onClick={()=>{setError("");setEditing(d);setEditingFloor("");setMode("department");}}>Assign floor</button>}
      </div>)}
    </section>}
  </div>;
}
