"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { DefectCatalogPanel } from "@/components/DefectCatalogPanel";
import { DefectPatternReview } from "@/components/DefectPatternReview";
import { WhatsAppSettings } from "@/components/WhatsAppSettings";
import { QualityReportJobs } from "@/components/QualityReportJobs";
import { WorkspacePerformance } from "@/components/WorkspacePerformance";
import { OrderProductPicker, type OrderProduct } from "@/components/OrderProductPicker";
import { SearchSelect } from "@/components/SearchSelect";
import { useOpenNew } from "@/lib/use-open-new";
import { CapaActionBoard } from "@/components/CapaActionBoard";
import { QualityOperationsMap } from "@/components/QualityOperationsMap";

type Row = Record<string, string | number | null>;
type Data = {
  cases: Row[]; hasMore: boolean; manager: boolean; reporter: boolean; userId?: string;
  threshold?: number; recurring?: Row[]; analytics?: Row[]; complaintSummary?: Row[];
  owners?: Row[]; departments?: Row[]; actions?: Row[]; events?: Row[];
  taxonomy?: { code: string; label: string; category: string; active: boolean }[];
  role?: string;
  overdue?: Row[]; trends?: Row[]; complaintTrends?: Row[]; postClosure?: Row[];
  evidence?: Row[]; productRates?: Row[]; defectGroups?: Row[];
};
const field = "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900";
const primary = "min-h-11 rounded-lg bg-qa-navy px-4 py-2 font-semibold text-white disabled:opacity-50";
const secondary = "min-h-11 rounded-lg border bg-white px-4 py-2 font-semibold text-qa-navy";
const title = (s: string) => s.replaceAll("_", " ").replace(/^./, c => c.toUpperCase());

function ReportTable({ rows, columns, name }: { rows: Row[]; columns: string[]; name: string }) {
  const [scrollTop,setScrollTop]=useState(0);
  const virtual=rows.length>100, rowHeight=40;
  const start=virtual?Math.max(0,Math.min(rows.length-20,Math.floor(scrollTop/rowHeight)-3)):0;
  const end=virtual?Math.min(rows.length,start+24):rows.length;
  function download() {
    if (!rows.length) return;
    const cell = (v: unknown) => {
      let s = String(v ?? "");
      if (/^\s*[=+@-]/.test(s)) s = "'" + s;
      return '"' + s.replaceAll('"', '""') + '"';
    };
    const csv = [columns.map(cell).join(","), ...rows.map(r => columns.map(k => cell(r[k])).join(","))].join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = name + ".csv"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <section className="space-y-3 rounded-xl border bg-white p-4 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{name}</h3>
      <button type="button" className={secondary} disabled={!rows.length} onClick={download}>Export CSV</button>
    </div>
    {!rows.length ? <p className="text-sm text-slate-600">No records available.</p> :
      <div className={virtual?"max-h-96 overflow-auto":"overflow-x-auto"} onScroll={virtual?e=>setScrollTop(e.currentTarget.scrollTop):undefined}>
        <table data-mobile-cards={!virtual||undefined} className="w-full text-left text-sm" aria-rowcount={rows.length+1}>
        <thead><tr>{columns.map(k=><th key={k} className="whitespace-nowrap p-2">{title(k)}</th>)}</tr></thead>
        <tbody>
          {virtual&&start>0&&<tr aria-hidden="true"><td colSpan={columns.length} style={{height:start*rowHeight}}/></tr>}
          {rows.slice(start,end).map((r,i)=><tr key={start+i} aria-rowindex={start+i+2} className="border-t" style={virtual?{height:rowHeight}:undefined}>
            {columns.map(k=><td key={k} data-label={title(k)} className={virtual?"max-w-48 truncate px-2":"p-2"} title={String(r[k]??"—")}>{r[k]??"—"}</td>)}</tr>)}
          {virtual&&end<rows.length&&<tr aria-hidden="true"><td colSpan={columns.length} style={{height:(rows.length-end)*rowHeight}}/></tr>}
        </tbody>
      </table></div>}
  </section>;
}

function QualityCharts({ trends, floors }: { trends:Row[]; floors:Row[] }) {
  const [selected,setSelected]=useState("");
  const [weekDetail,setWeekDetail]=useState("");
  const max=Math.max(1,...trends.map(r=>Number(r.inspected)||0));
  const totals=trends.reduce<{inspections:number;inspected:number;rejected:number;rework:number}>((a,r)=>({
    inspections:a.inspections+(Number(r.inspections)||0),
    inspected:a.inspected+(Number(r.inspected)||0),
    rejected:a.rejected+(Number(r.rejected)||0),
    rework:a.rework+(Number(r.rework)||0)
  }),{inspections:0,inspected:0,rejected:0,rework:0});
  return <section className="space-y-4 border bg-white p-4">
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" aria-label="Quality totals for the last 90 days">
      {[
        ["Inspections",totals.inspections.toLocaleString()],
        ["Pieces inspected",totals.inspected.toLocaleString()],
        ["Rejected",totals.rejected.toLocaleString()],
        ["Rework rate",totals.inspected?(totals.rework/totals.inspected*100).toFixed(1)+"%":"—"]
      ].map(([label,value])=><div key={label} className="border bg-slate-50 p-3">
        <p className="text-sm text-slate-600">{label}</p><p className="text-2xl font-semibold text-slate-900">{value}</p>
      </div>)}
    </div>
    <h3 className="font-semibold">Inspection activity · last 90 days</h3>
    {!trends.length&&<p className="border p-3 text-sm text-slate-600">No submitted or completed inspections in the last 90 days. Complete a QC inspection to populate this chart.</p>}
    {!!trends.length&&<div className="space-y-2 border p-3" aria-label="Weekly inspected pieces">
      <p className="text-xs text-slate-600">Week starting · Pieces inspected</p>
      {trends.map((r,i)=><button type="button" key={i}
        onClick={()=>setWeekDetail(`Week of ${r.week}: ${r.inspections} inspections, ${r.inspected} pieces, ${r.rejected} rejected, ${r.rework} rework`)}
        className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b py-2 text-left text-sm sm:grid-cols-[7rem_minmax(0,1fr)_4rem]">
        <span className="font-medium text-slate-700">{r.week}</span>
        <span className="col-span-2 row-start-2 h-3 bg-slate-100 sm:col-span-1 sm:row-start-auto" aria-hidden="true">
          <span className="block h-full bg-blue-600" style={{width:`${Math.max(0,Number(r.inspected)/max*100)}%`}}/>
        </span>
        <span className="text-right font-semibold tabular-nums">{Number(r.inspected).toLocaleString()}</span>
      </button>)}
    </div>}
    {weekDetail&&<p role="status" className="border p-2 text-sm">{weekDetail}</p>}
    <h3 className="font-semibold">Floor and department heatmap</h3>
    {!floors.length&&<p className="text-sm text-slate-600">No inspection data is available for the heatmap yet.</p>}
    <p className="text-xs text-slate-600">Rejected pieces / inspected pieces. Green: 0%, yellow: above 0%, orange: 5% or more, red: 10% or more. Select a cell for details.</p>
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">{floors.map((r,i)=>{
      const rate=Number(r.inspected)>0?Number(r.rejected)/Number(r.inspected)*100:null;
      const detail=`${r.floor} / ${r.department}: ${r.rejected} rejected of ${r.inspected} inspected`;
      return <button key={i} type="button" onClick={()=>setSelected(detail)} className="border p-3 text-left text-sm"
        style={{background:rate==null?"#fff":rate>=10?"#fecaca":rate>=5?"#ffedd5":rate>0?"#fef3c7":"#dcfce7"}}>
        <strong>{r.floor} · {r.department}</strong><div>{rate==null?"No sample":rate.toFixed(1)+"% rejected"}</div>
      </button>;
    })}</div>
    {selected&&<p role="status" className="border p-2 text-sm">{selected}</p>}
  </section>;
}

function QualityNotifications() {
  const [items,setItems]=useState<Row[]>([]);
  const [error,setError]=useState("");
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/complaints/notifications",{signal:controller.signal,cache:"no-store"}).then(async r=>{
      if(!r.ok) throw new Error("Notifications unavailable.");
      const j=await r.json(); setItems(j.notifications||[]);
    }).catch(e=>{if(!controller.signal.aborted)setError(String(e));});
    return ()=>controller.abort();
  },[refresh]);
  async function read(id:unknown) {
    const r=await fetch("/api/complaints/notifications",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({id})});
    if(!r.ok) {setError("Could not mark notification read.");return;}
    setRefresh(v=>v+1);
  }
  const alerts=items.filter(i=>["capa_overdue","defect_recurrence"].includes(String(i.kind))&&!i.read_at);
  return <section className="border bg-white p-4 space-y-2">
    <h3 className="font-semibold">Quality alerts · {alerts.length} unread</h3>
    {error&&<p role="alert">{error}</p>}
    {!alerts.length&&<p className="text-sm text-slate-600">No unread quality alerts.</p>}
    {alerts.map(i=><div key={String(i.id)} className="flex flex-wrap justify-between gap-2 border-t pt-2 text-sm">
      <span>{i.message}</span><button type="button" className="text-blue-700" onClick={()=>void read(i.id)}>Mark read</button>
    </div>)}
  </section>;
}
function RelatedComplaint({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [query,setQuery]=useState("");
  const [options,setOptions]=useState<{id:string;title:string}[]>([]);
  const [error,setError]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      try {
        const r=await fetch("/api/complaints?"+new URLSearchParams({search:query}),{signal:controller.signal});
        const j=await r.json();if(!r.ok)throw new Error(j.error||"Could not search complaints.");
        setOptions(j.cases||[]);setError("");
      } catch(e){if(!controller.signal.aborted)setError(String(e));}
    },200);
    return()=>{clearTimeout(timer);controller.abort();};
  },[query]);
  return <div className="space-y-2">
    <label className="text-sm font-medium">Search related complaints (optional)
      <input type="search" className={field} value={query} onChange={e=>setQuery(e.target.value)} placeholder="Title or order number"/>
    </label>
    <SearchSelect label="Related complaint" value={value} onChange={onChange}
      options={options.map(o=>({value:o.id,label:o.title}))}/>
    <input type="hidden" name="parentId" value={value}/>
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  </div>;
}

export default function Quality() {
  const [tab,setTab]=useState<"capa"|"reports"|"types"|"patterns"|"integrations">("reports");
  useEffect(()=>{
    const openSection=()=>{
      if(window.location.hash==="#analytics")setTab("reports");
      if(window.location.hash==="#capa")setTab("capa");
    };
    openSection();
    // The map with these links sits below the sections, so bring the chosen one into view.
    const followLink=()=>{openSection();document.getElementById("quality-sections")?.scrollIntoView({behavior:"smooth",block:"start"});};
    window.addEventListener("hashchange",followLink);
    return ()=>window.removeEventListener("hashchange",followLink);
  },[]);
  const [page,setPage]=useState(1),[search,setSearch]=useState(""),[revision,setRevision]=useState(0);
  const [data,setData]=useState<Data|null>(null),[error,setError]=useState(""),[notice,setNotice]=useState("");
  useEffect(()=>{const search=new URLSearchParams(window.location.search).get("search");
    if(search){setSearch(search);setTab("capa");setView("list");}
  },[]);
  const [busy,setBusy]=useState(false),[view,setView]=useState<"board"|"list">("board");
  const [defect,setDefect]=useState(""),[createOpen,setCreateOpen]=useState(false);
  useOpenNew("new_capa",()=>{setTab("capa");setCreateOpen(true);});
  const [product,setProduct]=useState<OrderProduct|null>(null),[parent,setParent]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      try {
        const r=await fetch("/api/quality?"+new URLSearchParams({kind:"capa",page:String(page),search}),{signal:controller.signal});
        const j=await r.json();if(!r.ok)throw new Error(j.error||"Could not load quality records.");
        setData(j);setError("");
        if(!j.recurring)setTab(current=>current==="reports"?"capa":current);
      } catch(e){if(!controller.signal.aborted)setError(String(e));}
    },200);
    return()=>{clearTimeout(timer);controller.abort();};
  },[page,search,revision]);
  async function save(e:FormEvent<HTMLFormElement>,action:string) {
    e.preventDefault();if(busy)return false;
    const form=e.currentTarget;setBusy(true);setError("");setNotice("");
    const values=Object.fromEntries([...new FormData(form)].filter(([,v])=>v!==""));
    try {
      const payload={...values,action,...(action==="create"?{kind:"capa",...(defect?{defectId:defect}:{})}:action==="threshold"?{threshold:Number(values.threshold)}:action==="taxonomy"?{active:values.active==="true"}:{})};
      const r=await fetch("/api/quality",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      const j=await r.json();if(!r.ok)throw new Error(j.error||"Could not save.");
      form.reset();setNotice("Changes saved.");setRevision(v=>v+1);return true;
    } catch(e){setError(String(e));return false;}finally{setBusy(false);}
  }
  async function create(e:FormEvent<HTMLFormElement>){
    if(await save(e,"create")){setCreateOpen(false);setView("list");setProduct(null);setParent("");setDefect("");}
  }
  async function scanAlerts() {
    setBusy(true); setError(""); setNotice("");
    try {
      const r=await fetch("/api/quality/scan",{method:"POST"}); const j=await r.json();
      if(!r.ok) throw new Error(j.error||"Alert scan failed.");
      setNotice(`Alert scan complete: ${j.overdue} overdue and ${j.recurrence} recurrence notifications created.`);
    } catch(e) { setError(String(e)); } finally { setBusy(false); }
  }
  function createFromDefect(id:string){setDefect(id);setTab("capa");setCreateOpen(true);
    requestAnimationFrame(()=>document.getElementById("create-capa")?.scrollIntoView({behavior:"smooth",block:"start"}));}
  return <main className="space-y-5">
    <header className="quality-page-header">
      <div><p className="page-kicker">Quality workspace</p><h1>Quality management</h1>
        <p>Track corrective actions, review trends and manage defect types.</p></div>
      <Link href="/complaints" className={secondary}>Open complaints</Link>
    </header>
    <nav id="quality-sections" className="quality-tabs scroll-mt-20" aria-label="Quality sections">
      {([["capa","CAPA"],["reports","Analytics"],["types","Defect types"],["patterns","Pattern review"],["integrations","Integrations"]] as const)
        .filter(([id])=>id==="capa"||(["patterns","integrations"].includes(id)?!!data?.manager:!!data?.recurring))
        .map(([id,label])=><button key={id} type="button" aria-current={tab===id?"page":undefined}
          className={tab===id?"selected":""} onClick={()=>{setTab(id);setNotice("");}}>{label}</button>)}
    </nav>
    {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}
      <button className="ml-3 underline" onClick={()=>setRevision(v=>v+1)}>Retry</button></p>}
    {notice&&<p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-800">{notice}</p>}
    {!data&&!error&&<p role="status">Loading quality records…</p>}
    {data?.manager&&tab==="patterns"&&<DefectPatternReview/>}
    {data?.manager&&tab==="integrations"&&<><WhatsAppSettings/><WorkspacePerformance/></>}
    {data&&tab==="capa"&&<>
      <section className="space-y-4 rounded-xl border bg-white p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-semibold">Corrective and preventive actions</h2>
          <p className="text-sm text-slate-600">Open a CAPA to see its stage, evidence and history.</p></div>
          {data.manager&&<button className={primary} onClick={()=>setCreateOpen(!createOpen)}>{createOpen?"Close form":"New CAPA"}</button>}</div>
        {createOpen&&data.manager&&<form id="create-capa" className="space-y-3 rounded-xl bg-indigo-50/50 p-4" onSubmit={e=>void create(e)}>
          <h3 className="font-semibold">Create CAPA</h3>
          <label className="text-sm font-medium">Title<input name="title" required minLength={3} maxLength={200} className={field}/></label>
          <label className="text-sm font-medium">Description<textarea name="description" required minLength={3} maxLength={5000} className={field}/></label>
          <OrderProductPicker value={product} onChange={setProduct}/>
          <RelatedComplaint value={parent} onChange={setParent}/>
          {defect&&<p className="text-sm">Linked recurring defect: {defect}</p>}
          <button disabled={busy} className={primary}>Create CAPA</button>
        </form>}
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1 text-sm font-medium">Search<input type="search" className={field} value={search}
            onChange={e=>{setSearch(e.target.value);setPage(1);}} placeholder={view==="board"?"Action, CAPA title or owner":"CAPA title or ID"}/></label>
          <div className="view-switch" role="group" aria-label="Show CAPA as">
            <button type="button" aria-pressed={view==="board"} onClick={()=>setView("board")}>Action board</button>
            <button type="button" aria-pressed={view==="list"} onClick={()=>setView("list")}>All CAPAs</button></div>
        </div>
      </section>
      {view==="board"&&<CapaActionBoard search={search} onChanged={()=>setRevision(v=>v+1)}/>}
      {view==="list"&&<>
        {!data.cases.length&&<p className="task-empty">No CAPA records found.</p>}
        {!!data.cases.length&&<ul className="record-list">{data.cases.map(r=><li key={String(r.id)}><Link href={`/quality/${r.id}`}>
          <span><strong>{r.title}</strong><small>{[r.order_number,r.sku,r.due_date&&`Due ${r.due_date}`].filter(Boolean).join(" · ")||"No order or product linked"}</small></span>
          <span className="case-pill">{title(String(r.status))}</span></Link></li>)}</ul>}
        <div className="flex items-center gap-3"><button className={secondary} disabled={page===1} onClick={()=>setPage(v=>v-1)}>Previous</button>
          Page {page}<button className={secondary} disabled={!data.hasMore} onClick={()=>setPage(v=>v+1)}>Next</button></div>
      </>}
    </>}
    {data&&tab==="reports"&&data.recurring&&<>
      <QualityNotifications/>
      {data.manager&&<button type="button" disabled={busy} onClick={()=>void scanAlerts()} className={secondary}>Run alert scan</button>}
      <QualityCharts trends={data.trends||[]} floors={data.analytics||[]}/>
      {data.manager&&<QualityReportJobs/>}
      {data.manager&&<form className="flex flex-wrap items-end gap-3 rounded-xl border bg-white p-4" onSubmit={e=>void save(e,"threshold")}>
        <label className="text-sm font-medium">Recurrence threshold<input className={field} name="threshold" type="number" min={2} max={1000} defaultValue={data.threshold} required/></label>
        <button disabled={busy} className={primary}>Save threshold</button></form>}
      <ReportTable rows={data.recurring} columns={["sku","defect_code","occurrences"]} name="Recurring defects"/>
      <ReportTable rows={data.defectGroups||[]} columns={["sku","category","codes","types","occurrences"]} name="Related defects by category"/>
      {data.manager&&data.recurring.map(r=><button className={secondary} key={String(r.defect_id)}
        onClick={()=>createFromDefect(String(r.defect_id))}>Create CAPA · {r.sku} / {r.defect_code}</button>)}
      <ReportTable rows={data.analytics||[]} columns={["floor","department","inspections","inspected","rejected","rework"]} name="Factory quality"/>
      <ReportTable rows={data.trends||[]} columns={["week","inspections","inspected","rejected","rework"]} name="Weekly inspection trends"/>
      <ReportTable rows={data.complaintTrends||[]} columns={["week","kind","total"]} name="Weekly complaint and CAPA trends"/>
      <ReportTable rows={data.overdue||[]} columns={["title","kind","due_date"]} name="Overdue cases"/>
      <ReportTable rows={data.postClosure||[]} columns={["title","sku","defect_code","recurrences"]} name="Recurrence after closure"/>
      <ReportTable rows={data.complaintSummary||[]} columns={["kind","status","total"]} name="Status totals"/>
      <section className="space-y-3">
        <p className="text-sm text-slate-600">Product rates, last 90 days. Defects per 100 inspected pieces and complaints per 100 inspections are separate measures.</p>
        <ReportTable name="Product quality rates" columns={["sku","inspections","pieces","defects","defects_per_100_pieces","complaints","complaints_per_100_inspections"]}
          rows={(data.productRates||[]).map(r=>({...r,
            defects_per_100_pieces:Number(r.pieces)>0?(Number(r.defects)/Number(r.pieces)*100).toFixed(2):null,
            complaints_per_100_inspections:Number(r.inspections)>0?(Number(r.complaints)/Number(r.inspections)*100).toFixed(2):null}))}/>
      </section>
    </>}
    {data&&tab==="types"&&data.manager&&<>
      <DefectCatalogPanel types={data.taxonomy||[]} onSaved={()=>setRevision(v=>v+1)}/>
      <form className="space-y-3 rounded-xl border bg-white p-4 sm:p-6" onSubmit={e=>void save(e,"taxonomy")}>
        <h2 className="font-semibold">Add or update a defect type</h2>
        <label className="text-sm">Code<input className={field} name="code" required maxLength={50}/></label>
        <label className="text-sm">Label<input className={field} name="label" required maxLength={100}/></label>
        <label className="text-sm">Category<input className={field} name="category" required maxLength={100}/></label>
        <label className="text-sm">Status<select className={field} name="active"><option value="true">Active</option><option value="false">Inactive</option></select></label>
        <button className={primary} disabled={busy}>Save type</button>
      </form>
    </>}
    {data&&tab==="types"&&!data.manager&&<section className="space-y-2 rounded-xl border bg-white p-4">
      <h2 className="text-lg font-semibold">Defect types</h2>
      {data.taxonomy?.map(t=><p key={t.code} className="text-sm">{t.label} · {t.active?"Active":"Inactive"}</p>)}
    </section>}
    {data?.role&&<QualityOperationsMap role={data.role} manager={!!data.manager}/>}
  </main>;
}
