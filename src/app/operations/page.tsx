"use client";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { SearchSelect } from "@/components/SearchSelect";
import { hasPermission } from "@/lib/auth/roles";
import { complaintLabel } from "@/lib/complaints/status";
import { calendarDay } from "@/lib/operations/home-tasks";

type Row=Record<string,any>;
type View="tasks"|"trace"|"history"|"suppliers"|"metrics";
const field="min-h-11 w-full border border-slate-300 bg-white px-3 py-2";
const button="min-h-11 border border-slate-300 bg-white px-4 py-2 font-medium text-blue-800";
const labels:Record<View,string>={tasks:"My work",trace:"Order trace",history:"Defect history",suppliers:"Supplier quality",metrics:"Quality metrics"};
const pct=(n:unknown,d:unknown)=>Number(d)>0?(100*Number(n)/Number(d)).toFixed(1)+"%":"—";
const shortDate=(v:unknown)=>calendarDay(v as string|null)||"No due date";
export default function Operations(){
  const [view,setView]=useState<View>("tasks"),[q,setQ]=useState(""),[query,setQuery]=useState("");
  const [data,setData]=useState<Row>({}),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [role,setRole]=useState(""),[loading,setLoading]=useState(false),[revision,setRevision]=useState(0);
  const [inspections,setInspections]=useState<Row[]>([]),[inspection,setInspection]=useState("");
  const [costOpen,setCostOpen]=useState(false),[busy,setBusy]=useState(false);
  const company=hasPermission(role,"qc:read_all")||hasPermission(role,"reports:view_all")||hasPermission(role,"reports:read_all");
  const canCost=hasPermission(role,"qc:update_all")||hasPermission(role,"qc:update_assigned");
  useEffect(()=>{const p=new URLSearchParams(window.location.search);const v=p.get("view");const search=p.get("q")||"";
    if(v&&Object.hasOwn(labels,v))setView(v as View);if(search){setQ(search);setQuery(search);}
  },[]);
  useEffect(()=>{fetch("/api/auth/me").then(r=>r.json()).then(d=>setRole(d.user?.roleId||"")).catch(()=>{});},[]);
  useEffect(()=>{
    const ctrl=new AbortController();setLoading(true);setError("");setData({});
    fetch("/api/operations?"+new URLSearchParams({view,q:query}),{signal:ctrl.signal}).then(async r=>{
      const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not load.");return d;
    }).then(d=>setData(d)).catch(e=>{if(!ctrl.signal.aborted)setError(String(e));})
      .finally(()=>{if(!ctrl.signal.aborted)setLoading(false);});
    return ()=>ctrl.abort();
  },[view,query,revision]);
  useEffect(()=>{
    if(!costOpen)return;
    const ctrl=new AbortController();
    fetch("/api/qc/inspections?stage=ALL",{signal:ctrl.signal}).then(async r=>{
      const d=await r.json();if(!r.ok)throw new Error(d.error);setInspections(d.inspections||[]);
    }).catch(e=>{if(!ctrl.signal.aborted)setError(String(e));});
    return ()=>ctrl.abort();
  },[costOpen]);
  async function saveCost(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget);setBusy(true);setError("");
    try{const r=await fetch("/api/operations",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({inspectionId:inspection,kind:f.get("kind"),amount:Number(f.get("amount")),
        currency:String(f.get("currency")).toUpperCase(),note:f.get("note")})});
      const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not save cost.");
      setNotice("Quality cost recorded.");setCostOpen(false);setInspection("");setRevision(v=>v+1);
    }catch(err){setError(String(err));}finally{setBusy(false);}}
  async function completeAction(e:FormEvent<HTMLFormElement>,id:string){
    e.preventDefault();const f=new FormData(e.currentTarget);setBusy(true);setError("");
    try{const r=await fetch("/api/quality",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({action:"completeAction",id,note:f.get("note")})});
      const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not complete action.");
      setNotice("Action completed.");setRevision(v=>v+1);
    }catch(err){setError(String(err));}finally{setBusy(false);}
  }
  const sections=(title:string,rows:Row[]|undefined,render:(r:Row)=>React.ReactNode)=> view==="tasks"&&!rows?.length?null:<section className="space-y-2">
    <h2 className="text-lg font-semibold">{title} · {rows?.length||0}</h2>
    {!rows?.length?<p className="border bg-white p-3 text-sm text-slate-600">Nothing to show.</p>:
      rows.map((r,i)=><article key={r.id||i} className="space-y-2 break-words overflow-hidden border bg-white p-3">{render(r)}</article>)}</section>;
  const inspectLink=(r:Row)=><Link className="font-semibold text-blue-700 underline" href={"/qc/inspection/"+r.id}>{r.inspection_number}</Link>;
  const employee=["EMPLOYEE_REPORTER","PRODUCTION_STAFF"].includes(role);
  const tabs=(Object.keys(labels) as View[]).filter(v=>(!employee||v==="tasks")&&(company||!["suppliers","metrics"].includes(v)));
  return <main className="space-y-5">
    <header><h1 className="text-2xl font-bold text-slate-900">My work</h1>
      <p className="text-sm text-slate-600">Your assignments, batch history and quality performance.</p></header>
    <nav className="flex flex-wrap gap-2" aria-label="Operations views">{tabs.map(v=><button key={v}
      className={view===v?"min-h-11 bg-blue-800 px-4 py-2 font-semibold text-white":button}
      aria-pressed={view===v} onClick={()=>{setView(v);setQ("");setQuery("");setNotice("");}}>{labels[v]}</button>)}</nav>
    {error&&<p role="alert" className="break-words border border-red-300 bg-red-50 p-3 text-red-800">{error.replace(/^Error:\s*/,"")} <button className="min-h-11 px-2 underline" onClick={()=>setRevision(v=>v+1)}>Retry</button></p>}
    {notice&&<p role="status" className="border bg-green-50 p-3 text-green-800">{notice}</p>}
    {(view==="trace"||view==="history")&&<form className="flex flex-col gap-2 sm:flex-row" onSubmit={e=>{e.preventDefault();setQuery(q.trim());setRevision(v=>v+1);}}>
      <input className={field+" min-w-0 flex-1"} type="search" required value={q} onChange={e=>setQ(e.target.value)}
        aria-label={view==="trace"?"Order, SKU or batch":"SKU"} placeholder={view==="trace"?"Search order, SKU or batch":"Search SKU"}/>
      <button className={button+" w-full sm:w-auto"}>Search</button></form>}
    {loading&&<p role="status">Loading…</p>}
    {!loading&&view==="tasks"&&<>
      <div className="grid grid-cols-2 gap-2" aria-label="Completed assigned stages">
        <div className="border bg-white p-3"><strong className="text-xl">{data.completionSummary?.week??0}</strong><p className="text-sm">Stages completed this week</p></div>
        <div className="border bg-white p-3"><strong className="text-xl">{data.completionSummary?.month??0}</strong><p className="text-sm">Stages completed this month</p></div>
      </div>
      {!["stageTasks","inspections","approvals","plans","rework","actions","complaints"].some(k=>data[k]?.length)&&<p className="alert">Nothing is assigned to you right now.</p>}
      {sections("Assigned production stages",data.stageTasks,(r)=><>
        <div className="flex flex-wrap items-center justify-between gap-2"><strong>{r.order_number} · {r.sku}</strong>
          <span className={r.completed?"text-green-800":"text-amber-800"}>{r.completed?"Completed":"Pending"}</span></div>
        <p>{r.stage.replaceAll("_"," ")} · Planned {shortDate(r.planned_date)}</p>
        {r.delay_reason&&<p className="text-sm">Schedule note: {r.delay_reason}</p>}
        {r.completed_at&&<p className="text-sm">Recorded {shortDate(r.completed_at)}</p>}
        <Link className="text-blue-700 underline" href={r.stage==="dispatch"?"/workspace/final_qc":"/manufacturing?"+new URLSearchParams({planId:r.plan_id,search:r.order_number})}>
          Open work</Link>
      </>)}
      {sections("My inspections",data.inspections,(r)=><>{inspectLink(r)} · {r.order_number} · {r.sku}<p className="text-sm">{r.stage.replaceAll("_"," ")} · {r.status}</p></>)}
      {sections("Awaiting my QA decision",data.approvals,(r)=><>{inspectLink(r)} · {r.order_number} · {r.sku}</>)}
      {sections("Assigned manufacturing routes",data.plans,(r)=><Link className="text-blue-700 underline" href={"/manufacturing?"+new URLSearchParams({planId:r.id,search:r.order_number})}>{r.order_number} · {r.sku}</Link>)}
      {sections("Assigned rework",data.rework,(r)=><><Link className="text-blue-700 underline" href={"/workspace/rework?reworkId="+r.id}>{r.rework_number}</Link>
        <p>{r.order_number} · {r.sku} · {r.rework_status} · Due {shortDate(r.target_completion_date)}</p></>)}
      {sections("Complaints",data.complaints,(r)=><><Link className="text-blue-700 underline" href={"/complaints/"+r.id}>{r.title}</Link>
        <p className="text-sm">{complaintLabel(r.status)} · {r.order_number}{r.due_date?" · due "+r.due_date:""}</p></>)}
      {sections("Open CAPA actions",data.actions,(r)=><><Link className="text-blue-700 underline" href={"/quality/"+r.case_id}>{r.title}</Link>
        <p>{r.description} · Due {shortDate(r.due_date)} {r.due_date&&calendarDay(r.due_date)!<calendarDay(new Date())!&&<strong className="text-red-700">Overdue</strong>}</p>
        <form className="flex flex-col gap-2 sm:flex-row" onSubmit={e=>void completeAction(e,r.id)}>
          <input className={field+" min-w-0 flex-1"} name="note" required minLength={3} maxLength={2000} placeholder="Completion note"/>
          <button className={button+" w-full sm:w-auto"} disabled={busy}>Complete action</button></form></>)}
    </>}
    {!loading&&view==="trace"&&(query?sections("Matching order lines",data.lines,(r)=><>
      <h3 className="font-semibold">{r.order_number} · {r.sku} · {r.product_name}</h3>
      <p>Batch {r.batch_number||"Unassigned"} · Ordered {r.ordered_quantity} · {r.sourcing||"No route"} {r.supplier_name||""}</p>
      {!!r.steps?.length&&<p className="text-sm">Route: {r.steps.map((s:string)=>s.replaceAll("_"," ")).join(" → ")}</p>}
      {r.checkpoints?.map((e:Row,i:number)=><div key={i} className="border-l-2 border-blue-300 pl-2 text-sm">
        <strong>{e.stage?.replaceAll("_"," ")} · {e.outcome}</strong><p>{e.notes}</p>
        {e.rootCause&&<p>Cause: {e.rootCause} · Correction: {e.correction||"Pending"} · Verification: {e.verification||"Pending"}</p>}</div>)}
      {r.hardware?.map((h:Row,i:number)=><p key={i} className="text-sm">{h.item} · Batch {h.batch} · {h.supplier} · {h.result||"Awaiting QC"}</p>)}
      {r.inspections?.map((i:Row)=><p key={i.id} className="text-sm"><Link className="text-blue-700 underline" href={"/qc/inspection/"+i.id}>{i.number}</Link> · {i.stage} · {i.status} · {i.accepted}/{i.inspected} accepted</p>)}
      {r.rework?.map((x:Row,i:number)=><p key={i} className="text-sm">{x.number} · {x.status} · {x.notes||"No repair notes"}</p>)}
      {r.clearances?.map((c:Row,i:number)=><div key={i} className="text-sm">{c.number} · {c.dispatched}/{c.cleared} dispatched · {c.status}
        {c.shipments?.map((sh:Row,j:number)=><p key={j}>Shipment {sh.number} · {sh.quantity} · {sh.tracking||"No tracking"}</p>)}</div>)}
    </>):<p className="border p-3">Search an order, SKU or batch to see its manufacturing and dispatch trail.</p>)}
    {!loading&&view==="history"&&(query?sections("Previous defects and fixes",data.history,(r)=><>
      <strong>{r.sku} · {r.defect_code} · {r.severity}</strong><p>{r.description}</p>
      <p className="text-sm">{r.order_number} · {r.inspection_number} · {shortDate(r.created_at)}</p>
      <p className="text-sm">Rework: {r.rework_number||"None"} · {r.rework_status||""} · {r.rework_notes||"No repair notes"}</p>
      <div className="flex flex-wrap gap-3 text-sm">
        {r.rework_id&&<Link className="text-blue-700 underline" href={"/workspace/rework?reworkId="+r.rework_id}>Open rework</Link>}
        {r.reinspection_id&&<Link className="text-blue-700 underline" href={"/qc/inspection/"+r.reinspection_id}>Reinspection</Link>}
      </div>
      <p className="text-sm">Root cause: {r.confirmed_root_cause||"Not confirmed"}</p>
      <p className="text-sm">Correction: {r.corrective_action||"Not recorded"} · Prevention: {r.preventive_action||"Not recorded"}</p>
    </>):<p className="border p-3">Search a SKU to find earlier defects and recorded repairs.</p>)}
    {!loading&&view==="suppliers"&&<>{sections("Supplier scorecard",data.suppliers,(r)=><>
      <h3 className="font-semibold">{r.name}</h3><p className="text-sm">{r.lines} outsourced lines · {r.inspections} final inspections</p>
      <p>Rejected {r.rejected}/{r.inspected} ({pct(r.rejected,r.inspected)}) · Rework {pct(r.rework,r.inspected)}</p>
      <p className="text-xs text-slate-600">Based on recorded final QC quantities for routed supplier lines.</p>
    </>)}{sections("Hardware receipts",data.hardware,(r)=><><strong>{r.name}</strong>
      <p>{r.lots} lots · {r.failed_lots} failed · {r.failed_quantity}/{r.quantity} units in failed lots</p>
      <p className="text-xs text-slate-600">Includes all recorded lots; unchecked lots are included in the total.</p></>)}</>}
    {!loading&&view==="metrics"&&<>
      <p className="text-sm text-slate-600">Last 90 days. Rates use inspected quantities; first pass yield uses the first final inspection per order line.</p>
      {sections("Product quality",data.metrics,(r)=><><strong>{r.sku}</strong><p>{r.inspections} inspections · {r.inspected} pieces</p>
        <p>Rejected {pct(r.rejected,r.inspected)} · Rework {pct(r.rework,r.inspected)}</p></>)}
      {sections("Final first pass yield",data.yieldByProduct,(r)=><><strong>{r.sku}</strong><p>{pct(r.accepted,r.inspected)} · {r.accepted}/{r.inspected} accepted</p></>)}
      {sections("Recorded quality costs",data.costs,(r)=><><strong>{r.kind}</strong><p>{r.currency} {r.amount}</p></>)}
    </>}
    {canCost&&<section className="space-y-3 border bg-white p-4">
      <button className={button} onClick={()=>setCostOpen(v=>!v)}>{costOpen?"Close cost form":"Record quality cost"}</button>
      {costOpen&&<form className="space-y-3" onSubmit={saveCost}>
        <SearchSelect label="Inspection" required value={inspection} onChange={setInspection} placeholder="Search inspection, order or SKU"
          options={inspections.map(i=>({value:i.id,label:i.inspection_number+" · "+i.order_number+" · "+i.sku}))}/>
        <label className="block">Cost type<select className={field} name="kind"><option value="rework">Rework</option><option value="scrap">Scrap</option><option value="other">Other</option></select></label>
        <div className="grid gap-2 sm:grid-cols-2"><label>Amount<input className={field} name="amount" type="number" min="0.01" step="0.01" required/></label>
          <label>Currency code<input className={field} name="currency" pattern="[A-Za-z]{3}" maxLength={3} required placeholder="INR"/></label></div>
        <label className="block">Cost reference / note<textarea className={field} name="note" minLength={3} maxLength={2000} required/></label>
        <button disabled={busy} className="min-h-11 w-full bg-blue-800 px-4 py-3 text-white disabled:opacity-50 sm:w-auto">Save cost</button>
      </form>}
    </section>}
  </main>;
}
