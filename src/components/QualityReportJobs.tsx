"use client";
import { useEffect, useState } from "react";
type Job={id:string;status:string;created_at:string;error_text:string|null};
export function QualityReportJobs(){
 const [jobs,setJobs]=useState<Job[]>([]),[revision,setRevision]=useState(0);
 const [error,setError]=useState(""),[busy,setBusy]=useState(false);
 useEffect(()=>{
  const c=new AbortController();
  fetch('/api/quality/exports',{signal:c.signal,cache:'no-store'}).then(async r=>{
    const j=await r.json();if(!r.ok)throw Error(j.error);setJobs(j.jobs);
  }).catch(e=>{if(!c.signal.aborted)setError(String(e));});
  return()=>c.abort();
 },[revision]);
 async function queue(){
  setBusy(true);setError('');
  try{const r=await fetch('/api/quality/exports',{method:'POST'});const j=await r.json();
   if(!r.ok)throw Error(j.error);setRevision(v=>v+1);
  }catch(e){setError(String(e));}finally{setBusy(false);}
 }
 return <section className="space-y-3 border bg-white p-4">
   <h2 className="font-semibold">Product quality export</h2>
   <p className="text-sm text-slate-600">A CSV of inspections, defects and complaints for each product over the last 90 days.</p>
   <div className="flex flex-wrap gap-2"><button disabled={busy} onClick={()=>void queue()} className="bg-blue-700 px-3 py-2 text-white">Create export</button>
     <button onClick={()=>setRevision(v=>v+1)} className="border px-3 py-2">Refresh</button></div>
   {error&&<p role="alert">{error}</p>}
   {jobs.map(j=><div key={j.id} className="flex flex-wrap justify-between gap-2 border-t pt-2 text-sm">
    <span>{new Date(j.created_at).toLocaleString()} · {j.status}</span>
    {j.status==='completed'&&<a className="text-blue-700 underline" href={'/api/quality/exports?id='+j.id}>Download CSV</a>}
    {j.error_text&&<span>{j.error_text}</span>}
   </div>)}
 </section>;
}
