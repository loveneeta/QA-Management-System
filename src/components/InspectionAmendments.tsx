"use client";
import { useEffect, useState } from "react";
import { SignatureField } from "@/components/SignatureField";
type Amendment={id:string;version_number:number;status:string;reason:string;requested_by_name:string;proposed_changes:Record<string,string|number>};
export function InspectionAmendments({id,canApprove,canRequest}:{id:string;canApprove:boolean;canRequest:boolean}){
 const [rows,setRows]=useState<Amendment[]>([]),[revision,setRevision]=useState(0);
 const [password,setPassword]=useState("");
 const [error,setError]=useState(""),[busy,setBusy]=useState(false);
 useEffect(()=>{
   const c=new AbortController();
   fetch('/api/qc/inspections/'+id+'/amendments',{signal:c.signal}).then(async r=>{
     const j=await r.json();if(!r.ok)throw Error(j.error);setRows(j.amendments);
   }).catch(e=>{if(!c.signal.aborted)setError(String(e));});
   return()=>c.abort();
 },[id,revision]);
 async function submit(body:unknown,form:HTMLFormElement){
   setBusy(true);setError('');
   try{
     const r=await fetch('/api/qc/inspections/'+id+'/amendments',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
     const j=await r.json();if(!r.ok)throw Error(j.error||'Request failed');
     form.reset();setRevision(v=>v+1);
   }catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);setPassword('');}
 }
 return <section className="space-y-3 border bg-white p-4">
  <h2 className="font-semibold">Inspection amendments</h2>
  <p className="text-sm text-slate-600">{canRequest?"Request a correction to a submitted inspection. An independent reviewer must decide it.":"Corrections requested after this inspection was submitted."}</p>
  {error&&<p role="alert" className="text-red-700">{error}</p>}
  {!canRequest&&!rows.length&&!error&&<p className="hint">None.</p>}
  {canRequest&&<form className="grid gap-2 sm:grid-cols-3" onSubmit={e=>{
    e.preventDefault();const f=e.currentTarget,v=new FormData(f),changes:Record<string,string|number>={};
    for(const k of ['acceptedQuantity','reworkQuantity','rejectedQuantity'])if(v.get(k)!=='')changes[k]=Number(v.get(k));
    if(v.get('notes'))changes.notes=String(v.get('notes'));
    void submit({action:'request',reason:v.get('reason'),proposedChanges:changes},f);
  }}>
   {['acceptedQuantity','reworkQuantity','rejectedQuantity'].map(k=><label key={k} className="text-sm">{k.replace('Quantity',' quantity')}
     <input type="number" min={0} max={10000} name={k} className="block w-full border p-2"/></label>)}
   <label className="sm:col-span-3">Proposed notes<input name="notes" className="block w-full border p-2"/></label>
   <label className="sm:col-span-3">Reason<textarea name="reason" required minLength={10} maxLength={2000} className="block w-full border p-2"/></label>
   <button disabled={busy} className="bg-blue-700 px-3 py-2 text-white">Request amendment</button>
  </form>}
  {rows.map(a=><article key={a.id} className="space-y-2 border-t pt-3">
    <strong>Version {a.version_number} · {a.status}</strong><p>{a.reason} · {a.requested_by_name}</p>
    {canApprove&&a.status==='pending'&&<form className="grid gap-2 sm:max-w-xl" onSubmit={e=>{
      e.preventDefault();const f=e.currentTarget,v=new FormData(f);
      void submit({action:'decide',amendmentId:a.id,decision:v.get('decision'),decisionNotes:v.get('decisionNotes'),password},f);
    }}><label className="text-sm">Decision<select name="decision" className="block w-full border p-2"><option value="approved">Approve</option><option value="rejected">Reject</option></select></label>
      <label className="text-sm">Reason<input name="decisionNotes" required minLength={3} className="block w-full border p-2"/></label>
      <SignatureField meaning="Decide this inspection amendment" value={password} onChange={setPassword}/>
      <button disabled={busy||!password} className="justify-self-start bg-qa-navy px-4 py-2 text-white disabled:opacity-50">Sign &amp; record</button></form>}
  </article>)}
 </section>;
}
