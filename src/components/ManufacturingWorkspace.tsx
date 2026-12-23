"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { hardwareChecks, hardwareKinds, stageLabels, stageTopics } from "@/lib/manufacturing";
import { RoutingFields, emptyRouting } from "./RoutingFields";
import { SearchSelect } from "./SearchSelect";

type Plan = { id:string; order_item_id:string; product_id:string; product_name:string; sku:string;
  order_number:string; sourcing:string; entry_stage:string; supplier_name:string|null; steps:string[];
  assigned_to:string|null; assigned_name:string|null };
type RecordRow = { id:string; plan_id:string; step_index:number; outcome:string; notes:string;
  recorded_by?:string;
  root_cause:string|null; correction:string|null; verification:string|null; recorded_at:string;
  nonconformance?:{disposition:string;quantity:number;location:string}|null;
  checklist?:{reference:string;items:{topic:string;result:string}[]} };
type Lot = { id:string; plan_id:string; kind:string; item_name:string; supplier_name:string; batch:string;
  quantity:number; specification:string; expiry_date:string|null };
type CheckRow = Omit<RecordRow,"plan_id"|"step_index"> & {hardware_id:string; checks:boolean[]};
type Data = { plans:Plan[]; events:RecordRow[]; hardware:Lot[]; checks:CheckRow[];
  unrouted:{id:string;product_id:string;order_number:string;sku:string;product_name:string}[];hasMoreUnrouted:boolean;
  finals:{id:string;order_item_id:string;inspection_number:string}[]; users:{id:string;full_name:string}[];
  templates:{id:string;product_id:string;stage:string;version:number;reference:string;topics:string[]}[];
  next:Record<string,number>; hasMore:boolean; permissions:{manage:boolean;manageRoutes:boolean;approve:boolean;record:boolean;recordAll:boolean;claim:boolean;manageTemplates:boolean;manageSuppliers:boolean;userId:string} };
const field="block w-full border border-qa-border bg-white px-3 py-2 text-sm";
const button="border border-qa-border bg-white px-4 py-2 text-sm font-semibold text-qa-navy disabled:opacity-50";
const primary="border border-blue-700 bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const label="block space-y-1 text-sm font-semibold";
function mergeData(a:Data,b:Data):Data {
  return {...b,plans:[...a.plans,...b.plans],events:[...a.events,...b.events],
    hardware:[...a.hardware,...b.hardware],checks:[...a.checks,...b.checks],finals:[...a.finals,...b.finals],
    templates:[...a.templates,...b.templates.filter(t=>!a.templates.some(x=>x.id===t.id))],
    next:{...a.next,...b.next}};
}
const names:Record<string,string>={in_house:"In house",outsource:"Outsourced",raw_material:"Raw material",
  component:"Component",assembly:"Assembly",supplier:"Supplier",hinge:"Hinge",screw:"Screw",
  adhesive:"Adhesive / Fevicol",sealant:"Sealant",slide:"Drawer slide",handle:"Handle",connector:"Connector",other:"Other"};
const resolutionFields = (required:boolean) => <fieldset className="space-y-2 border border-qa-border p-3">
  <legend className="px-1 text-sm font-semibold">Corrective action {required ? "(required)" : "(if resolving a failure)"}</legend>
  {["rootCause","correction","verification"].map((key,i)=><label className={label} key={key}>
    {["Confirmed root cause","Correction performed","Verification evidence / result"][i]}
    <textarea className={field} name={key} required={required} rows={2}/>
  </label>)}
</fieldset>;
function resolution(fd:FormData) {
  return Object.fromEntries(["rootCause","correction","verification"].map(k=>[k,String(fd.get(k)||"").trim()||undefined]));
}
function ContainmentFields() {
  return <fieldset className="space-y-2 border border-red-200 bg-red-50 p-3">
    <legend className="px-1 text-sm font-semibold">Nonconformance containment</legend>
    <label className={label}>Disposition<select className={field} name="disposition" required defaultValue="">
      <option value="">Select disposition</option><option value="red_bin">Red bin / segregated</option>
      <option value="quarantine">Quarantine</option><option value="rework">Rework</option><option value="reject">Reject</option>
    </select></label>
    <label className={label}>Affected quantity<input className={field} name="affectedQuantity" type="number" min="1" required/></label>
    <label className={label}>Location or containment reference<input className={field} name="location" required/></label>
  </fieldset>;
}
function containment(fd:FormData) {
  return fd.get("disposition")?{disposition:fd.get("disposition"),quantity:Number(fd.get("affectedQuantity")),location:fd.get("location")}:undefined;
}
function HistoryEntry({title,row}:{title:string;row:{outcome:string;notes:string;root_cause:string|null;
  correction:string|null;verification:string|null;recorded_at:string;checklist?:RecordRow["checklist"];nonconformance?:RecordRow["nonconformance"]}}) {
  return <div className="border-l-2 border-blue-600 bg-slate-50 p-3 text-sm">
    <strong>{title} · {row.outcome.toUpperCase()}</strong>
    <div className="text-xs text-slate-600">{new Date(row.recorded_at).toLocaleString()}</div>
    <p className="mt-1 whitespace-pre-wrap">{row.notes}</p>
    {row.nonconformance&&<p><b>Containment:</b> {row.nonconformance.disposition.replaceAll("_"," ")} · Qty {row.nonconformance.quantity} · {row.nonconformance.location}</p>}
    {row.checklist?.reference&&<p><b>Specification:</b> {row.checklist.reference}</p>}
    {row.checklist?.items?.map((item,i)=><p key={i}>{item.topic}: {item.result.toUpperCase()}</p>)}
    {row.root_cause && <p><b>Root cause:</b> {row.root_cause}</p>}
    {row.correction && <p><b>Correction:</b> {row.correction}</p>}
    {row.verification && <p><b>Verified:</b> {row.verification}</p>}
  </div>;
}

export function ManufacturingWorkspace() {
  const [data,setData]=useState<Data|null>(null);
  const [tab,setTab]=useState<"queue"|"hardware"|"history"|"setup"|"suppliers">("queue");
  const [suppliers,setSuppliers]=useState<{id:string;name:string;contact:string|null}[]>([]);
  const [planId,setPlanId]=useState("");
  const [search,setSearch]=useState("");
  const [query,setQuery]=useState("");
  const [history,setHistory]=useState<Data|null>(null);
  const [revision,setRevision]=useState(0);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [lotId,setLotId]=useState("");
  const [lotSupplier,setLotSupplier]=useState("");
  const [lotChecks,setLotChecks]=useState<boolean[]>([]);
  const [outcome,setOutcome]=useState("pass");
  const [routing,setRouting]=useState(emptyRouting);
  const [products,setProducts]=useState<{id:string;sku:string;name:string}[]>([]);
  const [setupProduct,setSetupProduct]=useState("");
  const [setupStage,setSetupStage]=useState("raw_material");
  const [setupTemplates,setSetupTemplates]=useState<Data["templates"]>([]);
  const load=useCallback(async()=>{
    const r=await fetch("/api/manufacturing?"+new URLSearchParams({q:query})); const d=await r.json();
    if(!r.ok) throw new Error(d.error||"Could not load manufacturing QC.");
    setData(d);
    const catalog=await fetch("/api/manufacturing?catalog=suppliers");
    if(catalog.ok)setSuppliers((await catalog.json()).suppliers||[]);
  },[query]);
  useEffect(()=>{load().catch(e=>setError(e.message));},[load]);
  useEffect(()=>{const params=new URLSearchParams(window.location.search);
    if(params.get("view")==="suppliers")setTab("suppliers");
    if(params.get("planId"))setPlanId(params.get("planId")!);
    if(params.get("search"))setSearch(params.get("search")!);
  },[]);
  useEffect(()=>{const timer=setTimeout(()=>setQuery(search.trim()),250);return ()=>clearTimeout(timer);},[search]);
  useEffect(()=>{
    if(!data?.permissions.manageTemplates)return;
    fetch("/api/products").then(async r=>{if(r.ok)setProducts((await r.json()).products||[]);}).catch(()=>{});
  },[data?.permissions.manageTemplates]);
  useEffect(()=>{
    if(!setupProduct)return;
    let cancelled=false;
    fetch("/api/manufacturing?"+new URLSearchParams({productId:setupProduct})).then(async r=>{
      const d=await r.json();if(!r.ok)throw new Error(d.error);if(!cancelled)setSetupTemplates(d.templates||[]);
    }).catch(e=>{if(!cancelled)setError(e.message);});
    return ()=>{cancelled=true;};
  },[setupProduct,revision]);
  const selectedProduct=data?.unrouted.find(p=>"unrouted:"+p.id===planId)?.product_id||
    data?.plans.find(p=>p.id===planId)?.product_id||data?.plans[0]?.product_id||data?.unrouted[0]?.product_id;
  useEffect(()=>{
    if(tab!=="history"||!selectedProduct){setHistory(null);return;}
    let cancelled=false;
    setHistory(null);
    fetch("/api/manufacturing?"+new URLSearchParams({productId:selectedProduct})).then(async r=>{
      const d=await r.json(); if(!r.ok)throw new Error(d.error); if(!cancelled)setHistory(d);
    }).catch(e=>{if(!cancelled)setError(e.message);});
    return ()=>{cancelled=true;};
  },[tab,selectedProduct,revision]);
  async function more(historyPage=false) {
    const source=historyPage?history:data;
    if(!source)return;
    setBusy(true);
    try {
      const params=new URLSearchParams({offset:String(source.plans.length),
        ...(historyPage&&selectedProduct?{productId:selectedProduct}:{q:query})});
      const r=await fetch("/api/manufacturing?"+params);const d=await r.json();
      if(!r.ok)throw new Error(d.error);
      if(historyPage)setHistory(mergeData(source,d));else setData(mergeData(source,d));
    } catch(e){setError(e instanceof Error?e.message:"Could not load more.");}
    finally{setBusy(false);}
  }
  async function save(payload:unknown) {
    setBusy(true);setError("");setNotice("");
    try {
      const r=await fetch("/api/manufacturing",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      const d=await r.json(); if(!r.ok) throw new Error(d.error||"Could not save.");
      setNotice("Record saved."); await load(); setRevision(v=>v+1); return true;
    } catch(e) {setError(e instanceof Error?e.message:"Could not save.");return false;}
    finally {setBusy(false);}
  }
  if(!data) return <main><h1 className="text-2xl font-bold">Manufacturing QC</h1>
    <p role={error?"alert":"status"}>{error||"Loading workspace…"}</p>
    {error&&<button className={button} onClick={()=>{setError("");void load().catch(e=>setError(e.message));}}>Retry</button>}</main>;
  const filtered=data.plans.filter(p=>(p.order_number+" "+p.sku+" "+p.product_name+" "+(p.supplier_name||"")).toLowerCase().includes(search.toLowerCase()));
  const unrouted=data.unrouted.filter(p=>(p.order_number+" "+p.sku+" "+p.product_name).toLowerCase().includes(search.toLowerCase()));
  const pending=unrouted.find(p=>"unrouted:"+p.id===planId)||(!filtered.length?unrouted[0]:undefined);
  const plan=pending?undefined:filtered.find(p=>p.id===planId)||filtered[0];
  const events=plan?data.events.filter(e=>e.plan_id===plan.id):[];
  const lots=plan?data.hardware.filter(h=>h.plan_id===plan.id):[];
  const next=plan?data.next[plan.id]:0;
  const step=plan?.steps[next];
  const template=data.templates.find(t=>t.product_id===plan?.product_id&&t.stage===step);
  const topics=!step||step==="hardware"?[]:(template?.topics||stageTopics[step]||[]);
  const canRecord=!!plan && data.permissions.record && (data.permissions.recordAll||plan.assigned_to===data.permissions.userId);
  const needsManager=["assembly_verify","packing"].includes(step||"")&&!data.permissions.approve;
  const ownAssembly=step==="assembly_verify"&&events.filter(e=>plan?.steps[e.step_index]==="assembly_fit"&&e.outcome==="pass").at(-1)?.recorded_by===data.permissions.userId;
  const activeLot=lots.find(l=>l.id===lotId);
  const failed=events.filter(e=>e.step_index===next).at(-1)?.outcome==="fail";
  const lotFailed=data.checks.filter(c=>c.hardware_id===lotId).at(-1)?.outcome==="fail";
  const completed=data.plans.reduce((n,p)=>n+data.next[p.id],0);
  const firstPass=data.plans.reduce((n,p)=>n+p.steps.filter((_,i)=>data.events.find(e=>e.plan_id===p.id&&e.step_index===i)?.outcome==="pass").length,0);
  const applicable=data.plans.reduce((n,p)=>n+p.steps.filter((_,i)=>{
    const e=data.events.find(e=>e.plan_id===p.id&&e.step_index===i);return e&&e.outcome!=="na";
  }).length,0);
  const holds=data.plans.filter(p=>
    data.events.filter(e=>e.plan_id===p.id&&e.step_index===data.next[p.id]).at(-1)?.outcome==="fail"||
    (data.next[p.id]<=p.steps.indexOf("hardware")&&data.hardware.filter(h=>h.plan_id===p.id)
      .some(h=>data.checks.filter(c=>c.hardware_id===h.id).at(-1)?.outcome==="fail"))).length;
  const stageMetrics=Object.keys(stageLabels).map(stage=>{
    const attempts=data.plans.flatMap(p=>{
      const i=p.steps.indexOf(stage);
      return i<0?[]:data.events.filter(e=>e.plan_id===p.id&&e.step_index===i);
    });
    const first=new Map<string,string>();
    for(const e of attempts)if(!first.has(e.plan_id))first.set(e.plan_id,e.outcome);
    const applicable=[...first.values()].filter(x=>x!=="na");
    return {stage,attempted:applicable.length,passed:applicable.filter(x=>x==="pass").length};
  }).filter(x=>x.attempted);
  const choose=(id:string)=>{setPlanId(id);setLotId("");setLotChecks([]);setOutcome("pass");setRouting(emptyRouting());setError("");setNotice("");};
  async function submitStep(e:FormEvent<HTMLFormElement>) {
    e.preventDefault(); if(!plan)return; const form=e.currentTarget, fd=new FormData(form);
    if(await save({action:"step",planId:plan.id,stepIndex:next,outcome,notes:fd.get("notes"),
      reference:fd.get("reference"),checkResults:fd.getAll("checkResult"),templateId:template?.id,
      inspectionId:fd.get("inspectionId")||undefined,nonconformance:containment(fd),...resolution(fd)})) {setOutcome("pass");form.reset();}
  }
  async function addLot(e:FormEvent<HTMLFormElement>) {
    e.preventDefault(); if(!plan)return; const form=e.currentTarget, fd=new FormData(form);
    if(await save({action:"hardware",planId:plan.id,kind:fd.get("kind"),itemName:fd.get("itemName"),
      supplierId:fd.get("supplierId"),batch:fd.get("batch"),quantity:Number(fd.get("quantity")),
      specification:fd.get("specification"),expiryDate:fd.get("expiryDate")||undefined})) {form.reset();setLotSupplier("");}
  }
  async function checkLot(e:FormEvent<HTMLFormElement>) {
    e.preventDefault(); if(!plan||!activeLot)return; const fd=new FormData(e.currentTarget);
    if(await save({action:"hardware_check",planId:plan.id,hardwareId:activeLot.id,
      outcome:lotChecks.every(Boolean)&&lotChecks.length===hardwareChecks(activeLot.kind).length?"pass":"fail",
      checks:lotChecks,notes:fd.get("notes"),nonconformance:containment(fd),...resolution(fd)})) {setLotId("");setLotChecks([]);}
  }
  return <main className="space-y-5">
    <header className="space-y-1 border-b border-qa-border pb-4">
      <p className="text-xs font-semibold uppercase tracking-wider text-blue-700">Furniture production</p>
      <h1 className="text-3xl font-bold">Manufacturing QC</h1>
      <p className="text-sm text-slate-600">Follow each order line from sourcing through packing, and retain the corrective history.</p>
    </header>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[["Order lines",data.plans.length],["Checks completed",completed],["Open holds",holds],
        ["First pass checks",applicable?Math.round(firstPass/applicable*100)+"%":"—"]].map(([k,v])=>
        <div className="border border-qa-border bg-white p-3" key={k}><p className="text-sm text-slate-600">{k}</p><strong className="text-2xl">{v}</strong></div>)}
    </div>
    <p className="text-xs text-slate-600">Metrics cover loaded visible order lines and the current search. Open holds count lines with an unresolved failure. First pass = checks passed on the first attempt / applicable checks attempted.</p>
    {stageMetrics.length>0&&<details className="border border-qa-border bg-white p-3">
      <summary className="cursor-pointer font-semibold">First pass by checkpoint</summary>
      <div className="mt-3 space-y-2">{stageMetrics.map(m=><div key={m.stage} className="flex flex-wrap justify-between gap-2 border-b border-qa-border pb-2 text-sm">
        <span>{stageLabels[m.stage]}</span><strong>{m.passed}/{m.attempted} · {Math.round(m.passed/m.attempted*100)}%</strong>
      </div>)}</div>
    </details>}
    {error&&<p role="alert" className="border border-red-300 bg-red-50 p-3 text-red-800">{error}</p>}
    {notice&&<p role="status" className="border border-green-300 bg-green-50 p-3 text-green-800">{notice}</p>}
    <section className="space-y-2 border border-blue-200 bg-blue-50 p-4">
      <h2 className="font-bold">Start a manufacturing check</h2>
      <p className="text-sm">Select an order line below, then record the next checkpoint in QC workflow. Hardware lots are entered in Hardware register.</p>
      {data.permissions.manageRoutes&&<p className="text-sm">Select an existing order marked Needs route to set up its manufacturing checks.</p>}
      {data.permissions.manage&&<p className="text-sm"><Link className="text-blue-700 underline" href="/orders">Open production orders</Link> to create a new order.</p>}
      {data.permissions.approve&&<p className="text-sm">Assign an inspector on the order line. QA managers verify assembly and packing.</p>}
      {data.permissions.claim&&<p className="text-sm">Select an unassigned line and choose Claim this route to start recording.</p>}
      {!data.permissions.record&&<p className="text-sm">Your role can manage or review orders. A QA inspector or QA manager records inspection results.</p>}
    </section>
    <nav className="flex flex-wrap gap-2" aria-label="Manufacturing views">
      {([["queue","QC workflow"],["hardware","Hardware register"],["history","Product history"],["suppliers","Suppliers"],
        ...(data.permissions.manageTemplates?[["setup","Check setup"] as const]:[])] as const).map(([key,title])=>
        <button key={key} className={tab===key?primary:button} onClick={()=>{setTab(key);setLotId("");setError("");setNotice("");}}>{title}</button>)}
    </nav>
    {!["setup","suppliers"].includes(tab)&&<><label className={label}>Find order, product, SKU or supplier
      <input className={field} type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search order number, SKU or product"/>
    </label>
    <SearchSelect label="Order line" value={pending?"unrouted:"+pending.id:plan?.id||""} onChange={choose}
      options={[...filtered.map(p=>({value:p.id,label:p.order_number+" · "+p.sku+" · "+p.product_name})),
        ...unrouted.map(p=>({value:"unrouted:"+p.id,label:p.order_number+" · "+p.sku+" · "+p.product_name+" · Needs route"}))]}/>
    {data.hasMoreUnrouted&&<p className="text-sm text-slate-600">More unrouted orders exist. Search by order number or SKU to find them.</p>}
    {data.hasMore&&<button className={button} disabled={busy} onClick={()=>void more()}>Load more order lines</button>}</>}
    {pending&&!["setup","suppliers"].includes(tab)&&<section className="space-y-3 border border-qa-border bg-white p-4">
      <h2 className="text-xl font-bold">{pending.order_number} · {pending.sku}</h2>
      <p>{pending.product_name}</p>
      {data.permissions.manageRoutes?<form className="space-y-3" onSubmit={async e=>{
        e.preventDefault();
        if(await save({action:"plan",orderItemId:pending.id,routing})) {
          setRouting(emptyRouting());setSearch("");setPlanId("");setTab("queue");
        }
      }}>
        <p className="text-sm">This order has no manufacturing route yet. Choose its source and starting stage.</p>
        <RoutingFields value={routing} onChange={setRouting}/>
        <button className={primary} disabled={busy}>Create route</button>
      </form>:<p className="text-sm">This order needs a route. Ask a QA manager or order manager to create it.</p>}
    </section>}
    {tab==="suppliers"&&<section className="space-y-3 border border-qa-border p-4">
      <h2 className="text-xl font-bold">Supplier directory</h2>
      {suppliers.length?suppliers.map(s=><div key={s.id} className="border-b border-qa-border py-2">
        <strong>{s.name}</strong>{s.contact&&<p className="text-sm">{s.contact}</p>}
      </div>):<p className="text-sm">No suppliers registered yet.</p>}
      {data.permissions.manageSuppliers&&<form className="space-y-3" onSubmit={async e=>{
        e.preventDefault();const form=e.currentTarget,fd=new FormData(form);
        if(await save({action:"supplier",name:fd.get("name"),contact:fd.get("contact")||undefined}))form.reset();
      }}>
        <h3 className="font-semibold">Register supplier</h3>
        <label className={label}>Supplier or workshop name<input className={field} name="name" required minLength={2} maxLength={180}/></label>
        <label className={label}>Contact details<input className={field} name="contact" maxLength={250}/></label>
        <button className={primary} disabled={busy}>Save supplier</button>
      </form>}
    </section>}
    {tab==="setup"&&data.permissions.manageTemplates&&<section className="space-y-3 border border-qa-border p-4">
      <h2 className="text-xl font-bold">Product checklist setup</h2>
      <p className="text-sm">Publish a version with the approved drawing or specification reference. Existing records retain their checklist.</p>
      <SearchSelect label="Product" required value={setupProduct} onChange={setSetupProduct}
        options={products.map(p=>({value:p.id,label:p.sku+" · "+p.name}))}/>
      <label className={label}>Checkpoint<select className={field} value={setupStage} onChange={e=>setSetupStage(e.target.value)}>
        {Object.keys(stageTopics).map(s=><option key={s} value={s}>{stageLabels[s]}</option>)}
      </select></label>
      {setupProduct&&<form key={setupProduct+setupStage+revision} className="space-y-3" onSubmit={async e=>{
        e.preventDefault();const fd=new FormData(e.currentTarget);
        await save({action:"template",productId:setupProduct,stage:setupStage,reference:fd.get("reference"),
          topics:String(fd.get("topics")).split("\n").map(s=>s.trim()).filter(Boolean)});
      }}>
        <label className={label}>Approved specification reference<input className={field} name="reference" required
          defaultValue={setupTemplates.find(t=>t.stage===setupStage)?.reference||""}/></label>
        <label className={label}>Check topics, one per line<textarea className={field} name="topics" required rows={6}
          defaultValue={(setupTemplates.find(t=>t.stage===setupStage)?.topics||stageTopics[setupStage]||[]).join("\n")}/></label>
        <button className={primary} disabled={busy}>Publish new version</button>
      </form>}
    </section>}
    {!["setup","suppliers"].includes(tab)&&(plan ? <>
      <section className="border border-qa-border bg-white p-4">
        <h2 className="text-xl font-bold">{plan.product_name} · {plan.sku}</h2>
        <p className="text-sm text-slate-600">{plan.order_number} · {names[plan.sourcing]} · {names[plan.entry_stage]}
          {plan.supplier_name?" · "+plan.supplier_name:""}</p>
        <p className="text-sm">Assigned QA: {plan.assigned_name||"Unassigned"} · {next}/{plan.steps.length} checks complete</p>
        {data.permissions.claim&&!plan.assigned_to&&<button className={primary} disabled={busy}
          onClick={()=>void save({action:"claim",planId:plan.id})}>Claim this route</button>}
        {data.permissions.approve&&<label className={label}>Assign inspector
          <select className={field} value={plan.assigned_to||""} disabled={busy}
            onChange={e=>{if(e.target.value)void save({action:"assign",planId:plan.id,userId:e.target.value});}}>
            <option value="">Choose QA member</option>{data.users.map(u=><option key={u.id} value={u.id}>{u.full_name}</option>)}
          </select>
        </label>}
      </section>
      {tab==="queue"&&<section className="space-y-4">
        <h2 className="text-xl font-bold">Quality checkpoints</h2>
        <ol className="divide-y divide-qa-border border border-qa-border">
          {plan.steps.map((s,i)=><li key={s} className={"flex items-center justify-between gap-3 p-3 "+(i===next?"bg-blue-50":"bg-white")}>
            <span><b>{i+1}. {stageLabels[s]||s}</b></span>
            <span className="flex flex-wrap items-center justify-end gap-2">
              <span className="text-xs font-semibold">{i<next?"Complete":i===next?(failed?"On hold":"Ready"):"Waiting"}</span>
              {i===next&&canRecord&&!needsManager&&!ownAssembly&&<button type="button" className={button}
                onClick={()=>{if(step==="hardware")setTab("hardware");else {
                  const form=document.getElementById("manufacturing-checkpoint-form");
                  form?.scrollIntoView({behavior:"smooth",block:"start"});form?.focus({preventScroll:true});
                }}}>{step==="hardware"?"Open register":"Record check"}</button>}
            </span>
          </li>)}
        </ol>
        {step==="hardware"&&<button className={button} onClick={()=>setTab("hardware")}>Open hardware register</button>}
        {step&&canRecord&&!needsManager&&!ownAssembly?<form id="manufacturing-checkpoint-form" tabIndex={-1} key={plan.id+next+(template?.id||"")} onSubmit={submitStep} className="space-y-3 border border-qa-border bg-white p-4">
          <h3 className="text-lg font-bold">Record: {stageLabels[step]}</h3>
          {step==="final"&&<p className="text-sm">Complete and approve <Link className="text-blue-700 underline" href="/workspace/final_qc">Final QC</Link> first.</p>}
          <label className={label}>Outcome<select className={field} value={outcome} onChange={e=>setOutcome(e.target.value)}>
            <option value="pass">Pass</option><option value="fail">Fail / hold</option>
            {step==="hardware"&&!lots.length&&<option value="na">Not applicable</option>}
          </select></label>
          <label className={label}>Approved specification / drawing reference
            <input className={field} name="reference" required defaultValue={template?.reference||""}/>
          </label>
          {topics.length>0&&<fieldset className="space-y-2 border border-qa-border p-3">
            <legend className="px-1 font-semibold">Inspection checklist</legend>
            {topics.map((topic,i)=><label className="grid gap-2 border-b border-qa-border pb-2 sm:grid-cols-[1fr_130px] sm:items-center" key={i}>
              <span className="text-sm">{topic}</span>
              <select className={field} required name="checkResult" defaultValue="">
                <option value="">Select result</option><option value="pass">Pass</option>
                <option value="fail">Fail</option><option value="na">N/A</option>
              </select>
            </label>)}
            <p className="text-xs text-slate-600">Explain any N/A items in the check notes.</p>
          </fieldset>}
          {step==="final"&&outcome==="pass"&&<label className={label}>Approved Final QC
            <select className={field} name="inspectionId" required><option value="">Select inspection</option>
              {data.finals.filter(f=>f.order_item_id===plan.order_item_id).map(f=><option key={f.id} value={f.id}>{f.inspection_number}</option>)}
            </select></label>}
          {step==="final"&&outcome==="pass"&&!data.finals.some(f=>f.order_item_id===plan.order_item_id)&&
            <p role="status" className="text-sm text-amber-800">No approved Final QC exists for this line yet. Open Final QC, create and approve the inspection, then return here.</p>}
          <label className={label}>Check notes and evidence reference
            <textarea name="notes" className={field} required rows={3} placeholder="Record the specification, observations and any hold reason"/>
          </label>
          {failed&&outcome==="pass"&&resolutionFields(true)}
          {outcome==="fail"&&<ContainmentFields/>}
          <button disabled={busy} className={primary}>Save checkpoint</button>
        </form>:step&&<p className="text-sm text-slate-600">{ownAssembly
          ?"A different QA manager must verify this assembly.":needsManager
          ?"A QA manager must record this verification.":data.permissions.claim&&!plan.assigned_to
          ?"Claim this route above to record the next check."
          :"The assigned QA inspector or a QA manager can record the next check."}</p>}
      </section>}
      {tab==="hardware"&&<section className="space-y-4">
        <h2 className="text-xl font-bold">Hardware and consumables</h2>
        <p className="text-sm text-slate-600">Record purchased hinges, screws, adhesives, sealants and other fittings by supplier and batch.</p>
        {lots.map(l=>{const last=data.checks.filter(c=>c.hardware_id===l.id).at(-1);return <div key={l.id} className="border border-qa-border p-3">
          <strong>{l.item_name} · {names[l.kind]}</strong><p className="text-sm">{l.supplier_name} · Batch {l.batch} · Qty {l.quantity}</p>
          <p className="text-sm">{l.specification}{l.expiry_date?" · Expiry "+l.expiry_date.slice(0,10):""}</p>
          <p className="text-sm font-semibold">{last?last.outcome.toUpperCase():"Awaiting QC"}</p>
          {canRecord&&next<=plan.steps.indexOf("hardware")&&<button className={button} onClick={()=>{setLotId(l.id);setLotChecks(hardwareChecks(l.kind).map(()=>false));}}>Record check</button>}
          {data.checks.filter(c=>c.hardware_id===l.id).map(c=><HistoryEntry key={c.id} title="Hardware check" row={c}/>)}
        </div>;})}
        {activeLot&&canRecord&&<form onSubmit={checkLot} className="space-y-3 border border-qa-border p-4">
          <h3 className="font-bold">Check {activeLot.item_name}</h3>
          <p className="text-sm">Tick each item that meets the approved specification. Any unchecked item records a failure.</p>
          {hardwareChecks(activeLot.kind).map((l,i)=><label key={l} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={!!lotChecks[i]} onChange={e=>setLotChecks(a=>a.map((v,j)=>i===j?e.target.checked:v))}/>{l}
          </label>)}
          <label className={label}>Observations<textarea className={field} required name="notes"/></label>
          {!lotChecks.every(Boolean)&&<ContainmentFields/>}
          {lotFailed&&lotChecks.every(Boolean)&&resolutionFields(true)}
          <button className={primary} disabled={busy}>Save hardware check</button>
        </form>}
        {(canRecord||data.permissions.manage)&&next<=plan.steps.indexOf("hardware")&&<form onSubmit={addLot} className="space-y-3 border border-qa-border p-4">
          <h3 className="font-bold">Register incoming lot</h3>
          <label className={label}>Type<select className={field} name="kind">{hardwareKinds.map(k=><option key={k} value={k}>{names[k]}</option>)}</select></label>
          <SearchSelect label="Supplier" name="supplierId" required value={lotSupplier} onChange={setLotSupplier}
            options={suppliers.map(s=>({value:s.id,label:s.name}))}/>
          {!suppliers.length&&<button type="button" className={button} onClick={()=>setTab("suppliers")}>Register a supplier first</button>}
          {[["itemName","Item / grade"],["batch","Batch or lot reference"],["quantity","Quantity"]].map(([k,l])=>
            <label className={label} key={k}>{l}<input className={field} name={k} required type={k==="quantity"?"number":"text"} min={k==="quantity"?1:undefined}/></label>)}
          <label className={label}>Specification or approved reference<textarea className={field} name="specification" required/></label>
          <label className={label}>Expiry date (if applicable)<input className={field} name="expiryDate" type="date"/></label>
          <button className={primary} disabled={busy}>Register lot</button>
        </form>}
      </section>}
      {tab==="history"&&<section className="space-y-3">
        <h2 className="text-xl font-bold">Product quality history</h2>
        <p className="text-sm text-slate-600">All visible orders for this SKU, including failed checks and verified corrections.</p>
        {!history&&<p role="status">Loading product history…</p>}
        {history?.plans.map(p=><div key={p.id} className="space-y-2 border border-qa-border p-3">
          <h3 className="font-bold">{p.order_number}</h3>
          {history.events.filter(e=>e.plan_id===p.id).map(e=><HistoryEntry key={e.id} title={stageLabels[p.steps[e.step_index]]||"Check"} row={e}/>)}
          {history.hardware.filter(h=>h.plan_id===p.id).map(h=><div key={h.id}><p className="text-sm font-semibold">{h.item_name} · {h.batch}</p>
            {history.checks.filter(c=>c.hardware_id===h.id).map(c=><HistoryEntry key={c.id} title="Hardware check" row={c}/>)}</div>)}
        </div>)}
        {history?.hasMore&&<button className={button} disabled={busy} onClick={()=>void more(true)}>Load older history</button>}
      </section>}
    </>:pending?null:<p className="border border-qa-border p-4 text-sm">No visible routes. {data.permissions.manageRoutes
      ?"Add a route above or create a production order.":data.permissions.claim
      ?"Ask an order manager to create a route, or clear your search to see available routes."
      :"Clear your search or ask the order manager to create a route."}</p>)}
  </main>;
}
