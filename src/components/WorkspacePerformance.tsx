"use client";
import { useEffect, useState } from "react";
type Metric={route:string;metric_name:string;samples:number;p75:number};
export function WorkspacePerformance(){
 const [metrics,setMetrics]=useState<Metric[]>([]),[error,setError]=useState(""),[refresh,setRefresh]=useState(0);
 useEffect(()=>{
  const c=new AbortController();fetch('/api/system/vitals',{signal:c.signal,cache:'no-store'}).then(async r=>{
   const j=await r.json();if(!r.ok)throw Error('Metrics unavailable');setMetrics(j.metrics);
  }).catch(e=>{if(!c.signal.aborted)setError(String(e));});return()=>c.abort();
 },[refresh]);
 return <section className="space-y-3 border bg-white p-4">
  <div className="flex justify-between"><h2 className="font-semibold">Workspace performance · 7 days</h2>
   <button onClick={()=>setRefresh(v=>v+1)} className="border px-3 py-1">Refresh</button></div>
  <p className="text-sm text-slate-600">Browser metrics are collected only when workspace vitals are enabled on the server.</p>
  {error&&<p role="alert">{error}</p>}
  {!metrics.length&&<p>No metric samples available.</p>}
  {metrics.map(m=><p key={m.route+m.metric_name} className="border-t pt-2 text-sm">{m.route} · {m.metric_name}: {Number(m.p75).toFixed(2)} {m.metric_name==='CLS'?'':'ms'} · p75 · {m.samples} samples</p>)}
 </section>;
}
