"use client";

import { useParams } from "next/navigation";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { CameraEvidenceModal } from "@/components/CameraEvidenceModal";
import { hasPermission } from "@/lib/auth/roles";
import { InspectionAmendments } from "@/components/InspectionAmendments";
import { WorkspaceFrame } from "@/components/WorkspaceFrame";

type Item = { verified_at?:string|null; reviewed?:boolean; id: string; piece_number: number; item_name: string; result: "pass"|"fail"|"na";
  measured_value: number|string|null; remarks: string|null; item_type?:string;
  nominal_value?:number|string|null; tolerance_mm?:number|string|null; unit?:string|null };
type Inspection = { quality_requirements?:{checklist?:{reference:string;version:number}|null}|null; id:string; inspection_number:string; stage:string; status:string; order_number:string;
  sku:string; product_name:string; inspected_quantity:number; accepted_quantity:number;
  rework_quantity:number; rejected_quantity:number; inspector_id:string; items:Item[] };
const field="w-full min-h-[44px] border border-slate-300 bg-white px-3 py-2";

function FinalCheckCard({item,onChange}:{item:Item;onChange:(patch:Partial<Item>)=>void}) {
  const measurement=item.item_type==="measurement"||item.nominal_value!=null;
  const outside=item.measured_value!=null&&item.measured_value!==""&&item.nominal_value!=null&&item.tolerance_mm!=null&&
    Math.abs(Number(item.measured_value)-Number(item.nominal_value))>Number(item.tolerance_mm);
  return <section className="space-y-2 border border-qa-border bg-white p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0 flex-1 basis-40">
        <h3 className="text-sm font-semibold text-qa-navy">{item.item_name}</h3>
        <p className="text-xs text-slate-500">{item.item_type||"Checklist"}</p>
      </div>
      <div role="group" aria-label={"Result for "+item.item_name} className="flex gap-1">
        {([["pass","Pass","bg-emerald-600 text-white"],["fail","Fail","bg-red-600 text-white"],
          ["na","N/A","bg-slate-600 text-white"]] as const).map(([result,label,active])=>
          <button key={result} type="button" aria-pressed={!!item.reviewed && item.result===result}
            disabled={result!=="fail"&&outside} onClick={()=>onChange({result,reviewed:true})}
            className={"min-h-[36px] min-w-[48px] border px-2 py-1 text-xs font-semibold disabled:opacity-50 "+
              (item.reviewed&&item.result===result?active:"border-qa-border bg-slate-50 text-slate-700")}>{label}</button>)}
      </div>
    </div>
    {measurement&&<div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-qa-border pt-2 text-xs">
      {item.nominal_value!=null&&<span className="font-medium">Target: {item.nominal_value} {item.unit||"mm"}
        {item.tolerance_mm!=null&&<> ±{item.tolerance_mm} mm</>}</span>}
      <label className="flex items-center gap-2">Measured
        <input type="number" step="any" value={item.measured_value??""}
          className="min-h-[36px] w-24 border border-qa-border bg-white px-2 text-sm"
          onChange={e=>{
            const value=e.target.value;
            const out=value!==""&&item.nominal_value!=null&&item.tolerance_mm!=null&&
              Math.abs(Number(value)-Number(item.nominal_value))>Number(item.tolerance_mm);
            onChange({measured_value:value,reviewed:false,...(out?{result:"fail" as const}:{})});
          }}/>
        {item.unit||"mm"}
      </label>
      {outside&&<span className="font-semibold text-red-700">Out of tolerance</span>}
    </div>}
    {item.result==="fail" ? <label className="block text-xs font-medium">Failure notes
      <input className="mt-1 min-h-[36px] w-full border border-qa-border px-2 text-sm" value={item.remarks||""}
        placeholder="Describe the issue" onChange={e=>onChange({remarks:e.target.value})}/>
    </label> : <details className="text-xs" open={item.remarks?true:undefined}>
      <summary className="cursor-pointer font-medium text-blue-700">Remarks</summary>
      <input aria-label={"Remarks for "+item.item_name} className="mt-1 min-h-[36px] w-full border border-qa-border px-2 text-sm"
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
        setInspection(data.inspection);setItems((data.inspection.items||[]).map((i:Item)=>({...i,reviewed:!!i.verified_at})));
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
  const unreviewedPieces=new Set(items.filter(i=>!i.reviewed).map(i=>i.piece_number));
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
        body:JSON.stringify({items:items.map(i=>({id:i.id,result:i.result,reviewed:!!i.reviewed,
          measuredValue:i.measured_value==null||i.measured_value===""?null:Number(i.measured_value),remarks:i.remarks})),
          acceptedQuantity:quantities.accepted,reworkQuantity:quantities.rework,rejectedQuantity:quantities.rejected,submit})});
      const result=await response.json();if(!response.ok)throw new Error(result.error||"Could not save inspection.");
      setInspection(current=>current?{...current,status:result.inspection?.status||result.status|| (submit?"submitted":"in_progress")}:current);
      setMessage(submit?"Submitted for QA review.":"Draft saved.");
    }catch(e){setError(String(e));}finally{setBusy(false);}
  }
  function confirmPiece(piece:number) {
    setItems(current=>current.map(i=>i.piece_number===piece &&
      (i.item_type!=="measurement" || (i.measured_value!=null && i.measured_value!==""))
      ? {...i,reviewed:true} : i));
  }
  function changeItem(id:string,patch:Partial<Item>){setItems(current=>current.map(i=>i.id===id?{...i,...patch}:i));}
  return <WorkspaceFrame><main className={isFinal?"space-y-3":"space-y-5"}>
    <Link href="/workspace/final_qc" className="text-sm text-teal-700 underline">← Final QC</Link>
    <div id="inspection-feedback">
      {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
      {message&&<p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-800">{message}</p>}
    </div>
    {!inspection&&!error&&<p>Loading inspection…</p>}
    {inspection&&<>
      <header className={isFinal?"flex flex-wrap items-center justify-between gap-2 border bg-white p-3":"border bg-white p-5"}>
        <div><p className="text-xs font-semibold text-blue-700">{isFinal?"Final QC inspection":"Quality inspection"}</p>
          <h1 className={isFinal?"text-lg font-bold":"text-2xl font-bold"}>{inspection.inspection_number}</h1>
          <p className="text-sm text-slate-600">{inspection.order_number} · {inspection.product_name} ({inspection.sku})</p>
          {inspection.quality_requirements?.checklist&&<p className="text-sm">Checklist: {inspection.quality_requirements.checklist.reference} · v{inspection.quality_requirements.checklist.version}</p>}</div>
        <p className="border bg-slate-50 px-2 py-1 text-xs font-semibold capitalize">{inspection.status.replaceAll("_"," ")}</p>
      </header>
      <div className="flex flex-wrap items-center gap-2">
      {editable&&<div className="flex flex-wrap gap-2">
        <button className="min-h-[36px] bg-qa-navy px-3 py-1 text-sm text-white" onClick={()=>setCamera("inspection_photo")}>Inspection photo</button>
        <button className="min-h-[36px] border bg-white px-3 py-1 text-sm" onClick={()=>setCamera("defect_photo")}>Defect photo</button>
      </div>}
      <Link href={"/operations?"+new URLSearchParams({view:"history",q:inspection.sku})} className="inline-flex min-h-[36px] items-center border bg-white px-3 py-1 text-sm">Defect history</Link>
      <Link href={"/operations?"+new URLSearchParams({view:"trace",q:inspection.order_number})} className="inline-flex min-h-[36px] items-center border bg-white px-3 py-1 text-sm">Order trace</Link>
      <Link href={`/qc/tests?inspectionId=${id}`} className="inline-flex min-h-[36px] items-center border bg-white px-3 py-1 text-sm">Test results</Link>
      </div>
      <form onSubmit={e=>void save(e,true)} className="space-y-3">
          <h2 className="text-base font-semibold">{isFinal?"Final QC checklist":"Checklist"}</h2>
          {pieces.length>0&&<div className="flex flex-wrap items-center gap-2 border border-qa-border bg-white p-2">
            <span className="text-xs font-semibold">Piece</span>
            {pieces.length<=20 ? pieces.map((p,i)=><button type="button" key={p} aria-pressed={pieceIndex===i}
              onClick={()=>setPieceIndex(i)}
              className={"min-h-[36px] min-w-[36px] border px-2 text-xs font-semibold "+
                (pieceIndex===i?"border-blue-700 bg-blue-700 text-white":"border-qa-border bg-white text-qa-navy")}>{p}</button>) :
              <select aria-label="Select piece" className="min-h-[36px] border border-qa-border bg-white px-2 text-sm"
                value={pieceIndex} onChange={e=>setPieceIndex(Number(e.target.value))}>
                {pieces.map((p,i)=><option key={p} value={i}>Piece {p}</option>)}
              </select>}
            <span className="ml-auto text-xs text-slate-600">{items.filter(i=>i.piece_number===pieces[pieceIndex]).length} checks</span>
          </div>}
        <p className="text-sm text-slate-600">{items.filter(i=>i.reviewed).length} of {items.length} checks reviewed. Select each result or confirm the displayed results for a piece after checking them.</p>
        <fieldset disabled={!editable||busy} className="space-y-3">
          {isFinal&&<button type="button" className="border px-3 py-2 text-sm" onClick={()=>confirmPiece(pieces[pieceIndex])}>Confirm displayed results for this piece</button>}
          {isFinal ? items.filter(i=>i.piece_number===pieces[pieceIndex]).map(item=>
            <FinalCheckCard key={item.id} item={item} onChange={patch=>changeItem(item.id,patch)}/>) :
          pieces.filter(piece=>piece===pieces[pieceIndex]).map(piece=><details open key={piece} className="border bg-white p-4">
            <summary className="cursor-pointer font-semibold">Piece {piece}</summary>
            <button type="button" className="mt-2 border px-3 py-2 text-sm" onClick={()=>confirmPiece(piece)}>Confirm displayed results for this piece</button>
            <div className="mt-3 space-y-4">{items.filter(i=>i.piece_number===piece).map(i=><div key={i.id} className="grid gap-2 border-t pt-3 sm:grid-cols-2">
              <strong className="sm:col-span-2">{i.item_name}</strong>
              <label className="text-sm">Result<select className={field} value={i.reviewed?i.result:""} onChange={e=>changeItem(i.id,{result:e.target.value as Item["result"],reviewed:true})}>
                <option value="">Not reviewed</option><option value="pass">Pass</option><option value="fail">Fail</option><option value="na">Not applicable</option></select></label>
              <label className="text-sm">Measurement (optional)<input type="number" step="any" className={field} value={i.measured_value??""}
                onChange={e=>changeItem(i.id,{measured_value:e.target.value,reviewed:false})}/></label>
              <label className="text-sm sm:col-span-2">Remarks<input className={field} value={i.remarks||""} onChange={e=>changeItem(i.id,{remarks:e.target.value})}/></label>
            </div>)}</div>
          </details>)}
        </fieldset>
        <fieldset disabled={!editable||busy} className="space-y-3">
          <section className="border bg-white p-3"><h2 className="mb-2 text-base font-semibold">Quantity outcome</h2>
            <div className="grid grid-cols-3 gap-2">{(["accepted","rework","rejected"] as const).map(k=><label key={k} className="text-sm capitalize">{k}
              <input type="number" min={0} required className={field} value={quantities[k]} onChange={e=>setQuantities(v=>({...v,[k]:Number(e.target.value)}))}/></label>)}</div>
            <p className={`mt-2 text-sm ${total===inspection.inspected_quantity?"text-green-700":"text-amber-800"}`}>
              Recorded {total} of {inspection.inspected_quantity} units. Accepted + rework + rejected must equal the inspected quantity.
            </p></section>
          {editable&&pieces.length>1&&<div className="flex flex-wrap gap-2">
            <button type="button" className="border px-3 py-2" disabled={pieceIndex===0} onClick={()=>setPieceIndex(i=>Math.max(0,i-1))}>Previous piece</button>
            <button type="button" className="border px-3 py-2" disabled={pieceIndex>=pieces.length-1} onClick={()=>setPieceIndex(i=>Math.min(pieces.length-1,i+1))}>Next piece</button>
            <button type="button" className="border px-3 py-2" onClick={()=>{const p=pieces.findIndex(n=>unreviewedPieces.has(n));if(p>=0)setPieceIndex(p);}}>Next unreviewed</button>
          </div>}
          {editable&&<div className="flex flex-wrap gap-2">
            <button type="button" onClick={e=>void save(e,false)} className="rounded-lg border bg-white px-4 py-3">Save draft</button>
            <button disabled={total!==inspection.inspected_quantity||items.some(i=>!i.reviewed)} className="rounded-lg bg-qa-navy px-4 py-3 text-white disabled:opacity-50">Submit for QA review</button>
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
  </main></WorkspaceFrame>;
}
