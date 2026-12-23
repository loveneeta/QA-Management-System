"use client";

import { useEffect, useState, type FormEvent } from "react";

type Department = { id: string; name: string; code: string; description?: string | null; floor_id?: string | null };
type Floor = { id: string; name: string; code: string; description: string | null;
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
        <p className="mt-1 text-sm text-qa-muted">Manage production areas and departments.</p></div>
      {canManage && <div className="flex flex-wrap gap-2">
        <button className="rounded-lg bg-qa-navy px-4 py-2 text-white" onClick={()=>{setError("");setEditing(null);setMode("floor");}}>Add floor</button>
        <button disabled={!floors.length} className="rounded-lg border bg-white px-4 py-2 disabled:opacity-50" onClick={()=>{setError("");setEditing(null);setEditingFloor("");setMode("department");}}>Add department</button>
      </div>}
    </header>
    {mode && <form key={mode+":"+(editing?.id||"new")} onSubmit={save} className="grid gap-3 rounded-xl border bg-white p-4 sm:grid-cols-2 sm:p-6">
      <h2 className="font-semibold sm:col-span-2">{editing?"Edit":"Add"} {mode}</h2>
      <label>Name<input name="name" defaultValue={editing?.name||""} required minLength={2} maxLength={100} className={field}/></label>
      <label>Code<input name="code" defaultValue={editing?.code||""} required minLength={2} maxLength={50} className={field}/></label>
      {mode === "department" && <label>Floor<select name="floorId" defaultValue={editingFloor} required className={field}>
        <option value="">Choose a floor</option>{floors.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>}
      <label className="sm:col-span-2">Description (optional)<textarea name="description" defaultValue={editing?.description||""} maxLength={500} className={field}/></label>
      {error && <p role="alert" className="text-red-700 sm:col-span-2">{error}</p>}
      <div className="flex gap-2"><button disabled={busy} className="rounded-lg bg-qa-navy px-4 py-2 text-white">{busy?"Saving…":"Save"}</button>
        <button type="button" className="rounded-lg border px-4 py-2" onClick={()=>setMode(null)}>Cancel</button></div>
    </form>}
    <div className="grid gap-3 md:grid-cols-2">{floors.map(f=><article key={f.id} className="rounded-xl border bg-white p-5">
      <h2 className="font-semibold">{f.name} <span className="text-sm text-qa-muted">· {f.code}</span></h2>
      {f.description && <p className="mt-1 text-sm text-qa-muted">{f.description}</p>}
      <p className="mt-3 text-xs font-semibold uppercase text-qa-muted">Departments</p>
      {canManage&&<button type="button" className="mt-2 border px-3 py-1 text-sm" onClick={()=>{
        setError("");setEditing(f);setMode("floor");}}>Edit floor</button>}
      <div className="mt-1 space-y-2 text-sm">{f.departments?.map(d=><div key={d.id} className="flex items-center justify-between gap-2">
        <span>{d.name} · {d.code}</span>{canManage&&<button type="button" className="border px-3 py-1" onClick={()=>{
          setError("");setEditing(d);setEditingFloor(f.id);setMode("department");}}>Edit</button>}
      </div>)}{!f.departments?.length&&"None added"}</div>
    </article>)}</div>
    {!floors.length && <p className="rounded-xl border bg-white p-5">No floors have been added.</p>}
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
