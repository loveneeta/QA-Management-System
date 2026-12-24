"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { SearchSelect } from "@/components/SearchSelect";
import { qcStages, suggestedChecks } from "@/lib/qc/checklist";
import { WorkspaceFrame } from "@/components/WorkspaceFrame";

type Category={id:string;name:string;code:string};
type Product={id:string;sku:string;name:string;category_id:string|null};
type Version={id:string;category_id:string;product_id:string|null;stage:string;version:number;reference:string;
  items:{name:string;type:"checklist"|"measurement";unit?:string;nominal?:number;tolerance?:number}[]};
type Row={name:string;type:"checklist"|"measurement";unit:string;nominal:string;tolerance:string};
const blank=():Row=>({name:"",type:"checklist",unit:"",nominal:"",tolerance:""});
const field="min-h-11 w-full border border-slate-300 bg-white px-3 py-2";
export default function Checklists(){
  const [catalog,setCatalog]=useState<{categories:Category[];products:Product[];versions:Version[]}>({categories:[],products:[],versions:[]});
  const [category,setCategory]=useState("");const [product,setProduct]=useState("");
  const [stage,setStage]=useState<string>("final");const [reference,setReference]=useState("");
  const [items,setItems]=useState<Row[]>([blank()]);const [message,setMessage]=useState("");const [busy,setBusy]=useState(false);
  async function load(){const r=await fetch("/api/qc/checklist-templates");const d=await r.json();if(!r.ok)throw new Error(d.error);setCatalog(d);}
  useEffect(()=>{void load().catch(e=>setMessage(String(e)));},[]);
  function change(index:number,patch:Partial<Row>){setItems(v=>v.map((r,i)=>i===index?{...r,...patch}:r));}
  async function save(e:React.FormEvent){e.preventDefault();setBusy(true);setMessage("");
    try{const r=await fetch("/api/qc/checklist-templates",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({categoryId:category,productId:product||undefined,stage,reference,items:items.map(i=>({
        name:i.name,type:i.type,unit:i.unit||undefined,nominal:i.nominal===""?undefined:Number(i.nominal),
        tolerance:i.tolerance===""?undefined:Number(i.tolerance)}))})});
      const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not save.");await load();
      setMessage("Checklist version "+d.version+" saved for new inspections.");setItems([blank()]);setReference("");
    }catch(err){setMessage(String(err));}finally{setBusy(false);}}
  return <WorkspaceFrame><main className="mx-auto max-w-4xl space-y-5 p-4 pb-24 sm:p-8">
    <Link className="text-blue-700 underline" href="/qc/config">← Photo & test setup</Link>
    <h1 className="text-2xl font-bold">Product checklists</h1>
    <p className="text-sm text-slate-600">Set a category baseline or override it for one product. New versions apply to new inspections only. Use approved specifications for measurements.</p>
    {message&&<p role="status" className="border bg-slate-50 p-3">{message}</p>}
    <form onSubmit={save} className="space-y-4 border bg-white p-4">
      <SearchSelect label="Category" required value={category} onChange={v=>{setCategory(v);setProduct("");}}
        options={catalog.categories.map(c=>({value:c.id,label:c.name,keywords:c.code}))}/>
      <SearchSelect label="Product override (optional)" value={product} onChange={setProduct}
        options={[{value:"",label:"Category baseline"},...catalog.products.filter(p=>p.category_id===category).map(p=>({value:p.id,label:p.sku+" · "+p.name}))]}/>
      <label className="block">Stage<select className={field} value={stage} onChange={e=>setStage(e.target.value)}>
        {qcStages.map(s=><option key={s} value={s}>{s.replaceAll("_"," ")}</option>)}</select></label>
      <label className="block">Approved specification reference<input required minLength={2} className={field} value={reference} onChange={e=>setReference(e.target.value)}/></label>
      <button type="button" disabled={!category} className="border px-3 py-2 text-blue-700 disabled:opacity-50"
        onClick={()=>{const name=catalog.categories.find(c=>c.id===category)?.name||"";
          setItems(suggestedChecks(name,stage).map(n=>({...blank(),name:n})));
          setMessage("Suggested checks loaded. Review and edit them against your approved specification before saving.");
        }}>Load suggested checks</button>
      {items.map((item,i)=><fieldset key={i} className="space-y-2 border p-3"><legend>Check {i+1}</legend>
        <label className="block">Check name<input required minLength={2} maxLength={220} className={field} value={item.name} onChange={e=>change(i,{name:e.target.value})}/></label>
        <label className="block">Type<select className={field} value={item.type} onChange={e=>change(i,{type:e.target.value as Row["type"]})}>
          <option value="checklist">Visual / functional</option><option value="measurement">Measurement</option></select></label>
        {item.type==="measurement"&&<div className="grid gap-2 sm:grid-cols-3">
          <label>Unit<input required className={field} value={item.unit} onChange={e=>change(i,{unit:e.target.value})}/></label>
          <label>Nominal (optional)<input type="number" step="any" className={field} value={item.nominal} onChange={e=>change(i,{nominal:e.target.value})}/></label>
          <label>Tolerance (optional)<input type="number" min="0" step="any" className={field} value={item.tolerance} onChange={e=>change(i,{tolerance:e.target.value})}/></label>
        </div>}
        {items.length>1&&<button type="button" className="text-red-700" onClick={()=>setItems(v=>v.filter((_,j)=>j!==i))}>Remove check</button>}
      </fieldset>)}
      <button type="button" disabled={items.length>=50} className="border px-3 py-2" onClick={()=>setItems(v=>[...v,blank()])}>Add check</button>{" "}
      <button disabled={busy||!category} className="bg-blue-700 px-4 py-3 text-white disabled:opacity-50">Save new version</button>
    </form>
    <section className="space-y-2"><h2 className="text-xl font-semibold">Version history</h2>
      {catalog.versions.filter(v=>v.category_id===category&&v.stage===stage).map(v=><article key={v.id} className="border bg-white p-3">
        <strong>{v.product_id?catalog.products.find(p=>p.id===v.product_id)?.sku:"Category baseline"} · v{v.version}</strong>
        <p>{v.reference}</p><ul className="list-inside list-disc text-sm">{v.items.map((i,k)=><li key={k}>{i.name}</li>)}</ul>
        <button type="button" className="mt-2 text-blue-700 underline" onClick={()=>{
          setProduct(v.product_id||"");setReference(v.reference);
          setItems(v.items.map(i=>({name:i.name,type:i.type,unit:i.unit||"",nominal:i.nominal==null?"":String(i.nominal),
            tolerance:i.tolerance==null?"":String(i.tolerance)})));
          setMessage("Version copied into the editor. Saving creates a new version.");
          window.scrollTo({top:0,behavior:"smooth"});
        }}>Copy to editor</button>
      </article>)}
    </section>
  </main></WorkspaceFrame>;
}
