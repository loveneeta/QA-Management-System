"use client";
import { useEffect, useState } from "react";

type Pattern={id:string;sku:string|null;defect_code:string;floor:string|null;department:string|null;
  occurrence_count:number;status:string;review_note:string|null};
export function DefectPatternReview() {
  const [rows,setRows]=useState<Pattern[]>([]);
  const [revision,setRevision]=useState(0);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    fetch('/api/quality/patterns',{signal:controller.signal,cache:'no-store'}).then(async r=>{
      const j=await r.json(); if(!r.ok)throw Error(j.error||'Could not load patterns');setRows(j.patterns);
    }).catch(e=>{if(!controller.signal.aborted)setMessage(String(e));});
    return ()=>controller.abort();
  },[revision]);
  async function submit(body:unknown) {
    setBusy(true);setMessage('');
    try {
      const r=await fetch('/api/quality/patterns',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const j=await r.json();if(!r.ok)throw Error(j.error||'Save failed');
      setMessage('Pattern review updated.');setRevision(v=>v+1);
    }catch(e){setMessage(String(e));}finally{setBusy(false);}
  }
  return <section className="space-y-3 border bg-white p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold">Defect pattern review</h2>
      <button disabled={busy} onClick={()=>void submit({action:'scan'})} className="border px-3 py-2">Scan recent defects</button>
    </div>
    <p className="text-sm text-slate-600">Review recurring patterns by product, floor and department. Merge only confirmed patterns for the same product.</p>
    {message&&<p role="status">{message}</p>}
    {!rows.length&&<p>No patterns yet. Run a scan to find candidates.</p>}
    {rows.map(p=><article key={p.id} className="space-y-2 border p-3">
      <strong>{p.sku||'Unassigned'} · {p.defect_code}</strong>
      <p>{p.floor||'No floor'} / {p.department||'No department'} · {p.occurrence_count} occurrences · {p.status}</p>
      {p.review_note&&<p>{p.review_note}</p>}
      {p.status==='candidate'&&<form className="grid gap-2 sm:grid-cols-2" onSubmit={e=>{
        e.preventDefault();const f=new FormData(e.currentTarget);
        void submit({action:'review',id:p.id,status:f.get('status'),note:f.get('note'),...(f.get('target')?{target:f.get('target')}:{})});
      }}>
        <select name="status" required className="border bg-white p-2"><option value="confirmed">Confirm</option><option value="dismissed">Dismiss</option><option value="merged">Merge</option></select>
        <select name="target" className="border bg-white p-2"><option value="">Merge target (if merging)</option>
          {rows.filter(t=>t.status==='confirmed'&&t.sku===p.sku&&t.id!==p.id).map(t=><option key={t.id} value={t.id}>{t.sku} · {t.defect_code}</option>)}
        </select>
        <input name="note" required minLength={3} maxLength={1000} placeholder="Review reason" className="border p-2"/>
        <button disabled={busy} className="border bg-blue-700 px-3 py-2 text-white">Save review</button>
      </form>}
    </article>)}
  </section>;
}
