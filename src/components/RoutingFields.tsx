"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { SearchSelect } from "./SearchSelect";

export type RoutingFieldsValue = { sourcing: string; entryStage: string; supplierId: string; finishInHouse: boolean };
export const emptyRouting = (): RoutingFieldsValue => ({sourcing:"",entryStage:"",supplierId:"",finishInHouse:false});
export function RoutingFields({value,onChange}:{value:RoutingFieldsValue;onChange:(v:RoutingFieldsValue)=>void}) {
  const field="block w-full border border-qa-border bg-white px-3 py-2 text-sm";
  const [suppliers,setSuppliers]=useState<{id:string;name:string}[]>([]);
  const [error,setError]=useState("");
  useEffect(()=>{
    if(value.sourcing!=="outsource")return;
    let live=true;
    const refresh=()=>fetch("/api/manufacturing?catalog=suppliers").then(async r=>{
      const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not load suppliers.");
      if(live){setSuppliers(d.suppliers||[]);setError("");}
    }).catch(e=>{if(live)setError(e.message);});
    void refresh();window.addEventListener("focus",refresh);
    return ()=>{live=false;window.removeEventListener("focus",refresh);};
  },[value.sourcing]);
  return <fieldset className="space-y-3 border border-qa-border bg-white p-3">
    <legend className="px-1 text-sm font-semibold">Production route</legend>
    <label className="block text-sm font-semibold">Source
      <select required className={field} value={value.sourcing} onChange={e=>onChange({
        sourcing:e.target.value,entryStage:e.target.value==="outsource"?"supplier":"",supplierId:"",finishInHouse:false
      })}>
        <option value="">Choose source</option><option value="in_house">In house</option><option value="outsource">Outsourced supplier</option>
      </select>
    </label>
    {value.sourcing==="in_house" && <label className="block text-sm font-semibold">Start production at
      <select required className={field} value={value.entryStage} onChange={e=>onChange({...value,entryStage:e.target.value})}>
        <option value="">Choose starting stage</option><option value="raw_material">Raw material</option>
        <option value="component">Component / machining</option><option value="assembly">Assembly</option>
      </select>
    </label>}
    {value.sourcing==="outsource" && <>
      <SearchSelect label="Supplier" required value={value.supplierId}
        onChange={supplierId=>onChange({...value,supplierId})}
        options={suppliers.map(s=>({value:s.id,label:s.name}))}/>
      {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
      <Link className="text-sm text-blue-700 underline" href="/manufacturing?view=suppliers" target="_blank">
        Manage suppliers in a new tab
      </Link>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={value.finishInHouse}
        onChange={e=>onChange({...value,finishInHouse:e.target.checked})}/> Sand and polish in house</label>
    </>}
  </fieldset>;
}
