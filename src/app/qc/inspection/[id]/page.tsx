"use client";

import { useParams } from "next/navigation";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { CameraEvidenceModal } from "@/components/CameraEvidenceModal";
import { hasPermission } from "@/lib/auth/roles";
import { InspectionAmendments } from "@/components/InspectionAmendments";

type Item = { id: string; piece_number: number; item_name: string; result: "pass"|"fail"|"na";
  measured_value: number|string|null; remarks: string|null; item_type?:string;
  nominal_value?:number|string|null; tolerance_mm?:number|string|null; unit?:string|null };
type Inspection = { id:string; inspection_number:string; stage:string; status:string; order_number:string;
  sku:string; product_name:string; inspected_quantity:number; accepted_quantity:number;
  rework_quantity:number; rejected_quantity:number; inspector_id:string; items:Item[] };
const field="w-full min-h-[44px] border border-slate-300 bg-white px-3 py-2";

function FinalCheckCard({item,onChange}:{item:Item;onChange:(patch:Partial<Item>)=>void}) {
  const measurement=item.item_type==="measurement"||item.nominal_value!=null;
  const outside=item.measured_value!=null&&item.measured_value!==""&&item.nominal_value!=null&&item.tolerance_mm!=null&&
    Math.abs(Number(item.measured_value)-Number(item.nominal_value))>Number(item.tolerance_mm);
  return <section className="space-y-3 border border-slate-300 bg-white p-4">
    <div>
      <h3 className="text-base font-semibold text-qa-navy">{item.item_name}</h3>
      {measurement&&item.nominal_value!=null&&<p className="mt-1 text-sm text-slate-600">
        Target: {item.nominal_value} {item.unit||"mm"}
        {item.tolerance_mm!=null&&<> · Tolerance: ±{item.tolerance_mm} mm</>}
      </p>}
    </div>
    <div role="group" aria-label={"Result for "+item.item_name} className="grid grid-cols-3 gap-2">
      {([["pass","Pass","border-green-700 bg-green-50 text-green-800"],
        ["fail","Fail","border-red-700 bg-red-50 text-red-800"],
        ["na","N/A","border-slate-600 bg-slate-100 text-slate-800"]] as const).map(([result,label,active])=>
        <button key={result} type="button" aria-pressed={item.result===result}
          disabled={result!=="fail"&&outside} onClick={()=>onChange({result})}
          className={"min-h-[44px] border px-2 py-2 text-sm font-semibold disabled:opacity-50 "+
            (item.result===result?active:"border-slate-300 bg-white text-slate-700")}>{label}</button>)}
    </div>
    {measurement&&<label className="block space-y-1 text-sm font-medium">Measured value {item.unit?"("+item.unit+")":""}
      <input type="number" step="any" className={field} value={item.measured_value??""}
        onChange={e=>{
          const value=e.target.value;
          const out=value!==""&&item.nominal_value!=null&&item.tolerance_mm!=null&&
            Math.abs(Number(value)-Number(item.nominal_value))>Number(item.tolerance_mm);
          onChange({measured_value:value,...(out?{result:"fail" as const}:{})});
        }}/>
    </label>}
    {outside&&<p className="text-sm font-medium text-red-700">Measurement is outside the recorded tolerance.</p>}
    {item.result==="fail" ? <label className="block space-y-1 text-sm font-medium">Defect / failure notes
      <textarea className={field} rows={2} value={item.remarks||""} placeholder="Describe the issue and location"
        onChange={e=>onChange({remarks:e.target.value})}/>
    </label> : <details className="text-sm" open={item.remarks?true:undefined}>
      <summary className="cursor-pointer font-medium text-blue-700">Add remarks</summary>
      <textarea aria-label={"Remarks for "+item.item_name} className={field+" mt-2"} rows={2}
        value={item.remarks||""} onChange={e=>onChange({remarks:e.target.value})}/>
    </details>}
  </section>;
}

export default function InspectionPage() {
  const { id } = useParams<{id:string}>();
  const [inspection,setInspection]=useState<Inspection|null>(null);
  const [items,setItems]=useState<Item[]>([]);
  const [role,setRole]=useState("");
  const [userId,setUserId]=useState("");
  const [decision,setDecision]=useState<"approved"|"rework_required"|"rejected">("approved");
  const [reviewNotes,setReviewNotes]=useState("");
  const [verified,setVerified]=useState([false,false,false]);
  const [name,setName]=useState("");
  const [company,setCompany]=useState("");
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const [camera,setCamera]=useState<"inspection_photo"|"defect_photo"|null>(null);
  const [quantities,setQuantities]=useState({accepted:0,rework:0,rejected:0});
  const [pieceIndex,setPieceIndex]=useState(0);
  useEffect(()=>{setPieceIndex(0);},[id]);
  useEffect(()=>{
    if(error||message) document.getElementById("inspection-feedback")?.scrollIntoView({behavior:"smooth",block:"center"});
  },[error,message]);

  useEffect(()=>{
    const controller=new AbortController();
    async function load() {
      try {
        const [r,m]=await Promise.all([
          fetch('/api/qc/inspections/'+encodeURIComponent(id),{signal:controller.signal}),
          fetch('/api/auth/me',{signal:controller.signal})
        ]);
        const data=await r.json();const me=await m.json();
        if(!r.ok) throw new Error(data.error||"Inspection unavailable.");
        setInspection(data.inspection);setItems(data.inspection.items||[]);
        setQuantities({accepted:data.inspection.accepted_quantity||0,rework:data.inspection.rework_quantity||0,rejected:data.inspection.rejected_quantity||0});
        setRole(me.user?.roleId||"");setUserId(me.user?.userId||"");setName(me.user?.fullName||"");setCompany(me.user?.tenantName||"");
      } catch(e) {if(!controller.signal.aborted)setError(String(e));}
    }
    void load();return()=>controller.abort();
  },[id]);
  const editable=!!inspection&&["draft","assigned","in_progress"].includes(inspection.status)&&
    (hasPermission(role,"qc:update_all")||hasPermission(role,"qc:update_assigned"));
  const total=quantities.accepted+quantities.rework+quantities.rejected;
  const pieces=[...new Set(items.map(i=>i.piece_number))].sort((a,b)=>a-b);
  const isFinal=inspection?.stage==="final";
  const canReview=!!inspection&&["submitted","under_review","completed"].includes(inspection.status)&&hasPermission(role,"qc:approve");
  async function recordReview(event:FormEvent) {
    event.preventDefault();if(!inspection||!canReview||busy||inspection.inspector_id===userId)return;
    setBusy(true);setError("");setMessage("");
    try {
      const response=await fetch('/api/qc/inspections/'+id+'/approve',{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({decision,notes:reviewNotes||undefined,packagingVerified:verified[0],
          labelingVerified:verified[1],customerRequirementsVerified:verified[2]})});
      const data=await response.json();if(!response.ok)throw new Error(data.error||"Could not record QA review.");
      setInspection(current=>current?{...current,status:decision}:current);
      setMessage("QA review recorded.");
    }catch(e){setError(String(e));}finally{setBusy(false);}
  }
  async function save(event:FormEvent,submit:boolean) {
    event.preventDefault();if(!inspection||!editable||busy)return;
    setBusy(true);setError("");setMessage("");
    try {
      const response=await fetch('/api/qc/inspections/'+id,{method:"PATCH",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({items:items.map(i=>({id:i.id,result:i.result,
          measuredValue:i.measured_value==null||i.measured_value===""?null:Number(i.measured_value),remarks:i.remarks})),
          acceptedQuantity:quantities.accepted,reworkQuantity:quantities.rework,rejectedQuantity:quantities.rejected,submit})});
      const result=await response.json();if(!response.ok)throw new Error(result.error||"Could not save inspection.");
      setInspection(current=>current?{...current,status:result.inspection?.status||result.status|| (submit?"submitted":"in_progress")}:current);
      setMessage(submit?"Submitted for QA review.":"Draft saved.");
    }catch(e){setError(String(e));}finally{setBusy(false);}
  }
  function changeItem(id:string,patch:Partial<Item>){setItems(current=>current.map(i=>i.id===id?{...i,...patch}:i));}
  return <main className="space-y-5">
    <Link href="/workspace/final_qc" className="text-sm text-teal-700 underline">← Final QC</Link>
    <div id="inspection-feedback">
      {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
      {message&&<p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-800">{message}</p>}
    </div>
    {!inspection&&!error&&<p>Loading inspection…</p>}
    {inspection&&<>
      <header className="border bg-white p-5"><p className="text-sm font-semibold text-blue-700">{isFinal?"Final QC inspection":"Quality inspection"}</p>
        <h1 className="text-2xl font-bold">{inspection.inspection_number}</h1>
        <p className="mt-1 text-sm text-slate-600">{inspection.order_number} · {inspection.product_name} ({inspection.sku})</p>
        <p className="mt-2 text-sm font-semibold">{inspection.status.replaceAll("_"," ")}</p></header>
      {editable&&<div className="flex flex-wrap gap-2">
        <button className="rounded-lg bg-qa-navy px-4 py-2 text-white" onClick={()=>setCamera("inspection_photo")}>Capture inspection photo</button>
        <button className="rounded-lg border bg-white px-4 py-2" onClick={()=>setCamera("defect_photo")}>Capture defect photo</button>
      </div>}
      <Link href={`/qc/tests?inspectionId=${id}`} className="inline-block rounded-lg border bg-white px-4 py-2 text-sm">Open test results</Link>
      <form onSubmit={e=>void save(e,true)} className="space-y-4">
          <h2 className="text-lg font-semibold">{isFinal?"Final QC checklist":"Checklist"}</h2>
          {isFinal&&pieces.length>0&&<div className="space-y-2 border bg-white p-3">
            <p className="text-sm text-slate-600">Choose a piece, mark each check and record any defects. Changes stay here as you move between pieces.</p>
            <label className="block text-sm font-semibold">Piece
              <select className={field} value={pieceIndex} onChange={e=>setPieceIndex(Number(e.target.value))}>
                {pieces.map((p,i)=><option key={p} value={i}>Piece {p} ({i+1} of {pieces.length})</option>)}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" disabled={pieceIndex===0} onClick={()=>setPieceIndex(i=>i-1)}
                className="min-h-[44px] border bg-white px-3 py-2 disabled:opacity-40">Previous piece</button>
              <button type="button" disabled={pieceIndex>=pieces.length-1} onClick={()=>setPieceIndex(i=>i+1)}
                className="min-h-[44px] border bg-white px-3 py-2 disabled:opacity-40">Next piece</button>
            </div>
          </div>}
        <fieldset disabled={!editable||busy} className="space-y-3">
          {isFinal ? items.filter(i=>i.piece_number===pieces[pieceIndex]).map(item=>
            <FinalCheckCard key={item.id} item={item} onChange={patch=>changeItem(item.id,patch)}/>) :
          pieces.map(piece=><details key={piece} className="border bg-white p-4">
            <summary className="cursor-pointer font-semibold">Piece {piece}</summary>
            <div className="mt-3 space-y-4">{items.filter(i=>i.piece_number===piece).map(i=><div key={i.id} className="grid gap-2 border-t pt-3 sm:grid-cols-2">
              <strong className="sm:col-span-2">{i.item_name}</strong>
              <label className="text-sm">Result<select className={field} value={i.result} onChange={e=>changeItem(i.id,{result:e.target.value as Item["result"]})}>
                <option value="pass">Pass</option><option value="fail">Fail</option><option value="na">Not applicable</option></select></label>
              <label className="text-sm">Measurement (optional)<input type="number" step="any" className={field} value={i.measured_value??""}
                onChange={e=>changeItem(i.id,{measured_value:e.target.value})}/></label>
              <label className="text-sm sm:col-span-2">Remarks<input className={field} value={i.remarks||""} onChange={e=>changeItem(i.id,{remarks:e.target.value})}/></label>
            </div>)}</div>
          </details>)}
        </fieldset>
        {isFinal&&pieces.length>1&&<div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={pieceIndex===0} onClick={()=>setPieceIndex(i=>i-1)}
            className="min-h-[44px] border bg-white px-3 py-2 disabled:opacity-40">Previous piece</button>
          <button type="button" disabled={pieceIndex>=pieces.length-1} onClick={()=>setPieceIndex(i=>i+1)}
            className="min-h-[44px] border bg-white px-3 py-2 disabled:opacity-40">Next piece</button>
        </div>}
        <fieldset disabled={!editable||busy} className="space-y-3">
          <section className="rounded-xl border bg-white p-4"><h2 className="mb-3 font-semibold">Quantity outcome</h2>
            <div className="grid gap-3 sm:grid-cols-3">{(["accepted","rework","rejected"] as const).map(k=><label key={k} className="text-sm capitalize">{k}
              <input type="number" min={0} required className={field} value={quantities[k]} onChange={e=>setQuantities(v=>({...v,[k]:Number(e.target.value)}))}/></label>)}</div>
            <p className={`mt-2 text-sm ${total===inspection.inspected_quantity?"text-green-700":"text-amber-800"}`}>
              Recorded {total} of {inspection.inspected_quantity} units. Accepted + rework + rejected must equal the inspected quantity.
            </p></section>
          {editable&&<div className="flex flex-wrap gap-2">
            <button type="button" onClick={e=>void save(e,false)} className="rounded-lg border bg-white px-4 py-3">Save draft</button>
            <button disabled={total!==inspection.inspected_quantity} className="rounded-lg bg-qa-navy px-4 py-3 text-white disabled:opacity-50">Submit for QA review</button>
          </div>}
        </fieldset>
      </form>
      {canReview&&<section className="border bg-white p-5">
        <h2 className="text-lg font-semibold">QA review</h2>
        {inspection.inspector_id===userId?<p className="mt-2 text-amber-800">A different QA reviewer must decide this inspection.</p>:
          <form onSubmit={recordReview} className="mt-3 space-y-3">
            <label className="block text-sm font-medium">Decision<select className={field} value={decision} onChange={e=>setDecision(e.target.value as typeof decision)}>
              <option value="approved">Approve</option><option value="rework_required">Request rework</option><option value="rejected">Reject</option>
            </select></label>
            <label className="block text-sm font-medium">Review notes<textarea className={field} value={reviewNotes} onChange={e=>setReviewNotes(e.target.value)} maxLength={4000}/></label>
            {inspection.stage==="final"&&decision==="approved"&&<fieldset className="space-y-2 border p-3">
              <legend className="font-semibold">Confirm before clearance</legend>
              {["Packaging verified","Labeling verified","Customer requirements verified"].map((label,i)=><label key={label} className="flex items-center gap-2">
                <input type="checkbox" checked={verified[i]} onChange={e=>setVerified(v=>v.map((x,k)=>k===i?e.target.checked:x))}/>{label}
              </label>)}
            </fieldset>}
            <button disabled={busy||!userId||(inspection.stage==="final"&&decision==="approved"&&!verified.every(Boolean))} className="bg-qa-navy px-4 py-3 text-white disabled:opacity-50">Record QA decision</button>
          </form>}
      </section>}
      {["submitted","under_review","completed","approved","rework_required","rejected"].includes(inspection.status) &&
        <InspectionAmendments id={id} canApprove={hasPermission(role,"qc:approve")}/>}
      {camera&&<CameraEvidenceModal isOpen onClose={()=>setCamera(null)} inspectionId={id}
        stage={inspection.stage==="inline"||inspection.stage==="midline"||inspection.stage==="raw_material"||inspection.stage==="component"||inspection.stage==="white_goods"?inspection.stage:"final"}
        orderNumber={inspection.order_number} sku={inspection.sku} productName={inspection.product_name}
        companyName={company} companyWatermark={company} inspectionNumber={inspection.inspection_number}
        inspectorName={name} evidenceType={camera} showToast={(type,text)=>type==="error"?setError(text):setMessage(text)}
        onEvidenceUploaded={async()=>{setCamera(null);setMessage("Photo saved.");}}/>}
    </>}
  </main>;
}
