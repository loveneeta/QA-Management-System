"use client";

import { useState } from "react";
import { canOpenWorkspace } from "@/lib/auth/workspace-access";
import Link from "next/link";
import { ArrowDown, ArrowRight, BarChart3, Boxes, ClipboardCheck, FileClock, FileSearch, PackageCheck, Settings2, ShieldCheck, Truck } from "lucide-react";

const allBranches = [
  { id:"supplier", label:"Supplier quality", text:"Supplier and hardware receipt checks", href:"/manufacturing", cta:"Open supplier and hardware flow" },
  { id:"product", label:"Product registration", text:"Product specifications and drawings", href:"/products", cta:"Open products" },
  { id:"complaint", label:"Customer complaints", text:"Customer issue intake and follow-up", href:"/complaints", cta:"Open complaints" },
];

const allSteps = [
  { id:"inspection", label:"Inspections", text:"Run the assigned in-process or product quality check.", href:"/qc/inline", icon:ClipboardCheck, cta:"Open inspections" },
  { id:"risk", label:"Risk review", text:"Review defect severity, affected quantities and product or order impact.", href:"/operations?view=trace", icon:ShieldCheck, cta:"Review order trace" },
  { id:"investigation", label:"Investigation & root cause", text:"Record suspected and confirmed causes, owners and supporting evidence.", href:"/quality#capa", icon:FileSearch, cta:"Open investigations" },
  { id:"capa", label:"CAPA plan", text:"Assign corrective and preventive actions with due dates and completion notes.", href:"/quality#capa", icon:PackageCheck, cta:"Manage CAPA" },
  { id:"change", label:"Change control", text:"Update product, process or quality setup records that need correction.", href:"/qc/config", icon:Settings2, cta:"Open quality setup" },
  { id:"effectiveness", label:"Effectiveness analysis", text:"Review repeat defects and quality trends after actions are completed.", href:"/quality#analytics", icon:BarChart3, cta:"View quality analytics" },
];

const allTools = [
  { label:"Reports & dashboards", description:"Trends, recurrence and product quality rates.", href:"/quality#analytics", icon:BarChart3 },
  { label:"Audit history", description:"Review recorded CAPA events and decisions.", href:"/quality#capa", icon:FileClock },
  { label:"Workflows & rules", description:"Open production routes and quality checkpoints.", href:"/manufacturing", icon:Boxes },
  { label:"Product documents", description:"Open drawings and product specifications.", href:"/products", icon:PackageCheck },
  { label:"Final QC & dispatch", description:"Review finished goods and dispatch gates.", href:"/workspace/final_qc", icon:Truck },
];

/** Shows only the places this role can open. */
export function QualityOperationsMap({ role, manager }: { role: string; manager: boolean }) {
  const usable = <T extends { href: string }>(items: T[]) => items.filter((i) => i.href === "/quality#analytics" ? manager : i.href.includes("view=trace") ? canOpenWorkspace("/orders", role) : canOpenWorkspace(i.href.split(/[?#]/)[0], role));
  const flow = usable(allSteps), platformTools = usable(allTools), branches = usable(allBranches);
  const [chosen, setSelected] = useState(allSteps[0]);
  const selected = flow.find((s) => s.id === chosen.id) || flow[0];
  if (!selected) return null;
  const SelectedIcon = selected.icon;
  return <section className="overflow-hidden border border-slate-200 bg-white" aria-labelledby="quality-flow-title">
    <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-blue-800">Connected quality operations</p>
        <h2 id="quality-flow-title" className="mt-1 text-lg font-bold text-slate-900">Follow a quality issue from source to verified action</h2>
      </div>
      {canOpenWorkspace("/manufacturing",role)&&<Link href="/manufacturing" className="inline-flex min-h-10 items-center justify-center gap-2 bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">Open operations hub <ArrowRight size={16}/></Link>}
    </div>

    <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,1.25fr)_minmax(0,1fr)] lg:items-center lg:gap-6 lg:px-6">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
        {branches.filter(b=>b.id!=="complaint").map((item)=><Link key={item.id} href={item.href} className="border border-slate-200 bg-slate-100 px-4 py-3 hover:border-blue-500 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700">
          <span className="block font-semibold text-slate-900">{item.label}</span><span className="mt-1 block text-xs text-slate-600">{item.text}</span>
        </Link>)}
        <div className="hidden items-center justify-end text-slate-400 lg:flex" aria-hidden="true"><span className="h-px w-5 bg-slate-300"/><ArrowRight size={16}/></div>
      </div>

      <ol className="relative border-l-4 border-slate-200 pl-4 sm:pl-5" aria-label="Investigation and corrective action flow">
        {flow.map((step,index)=>{
          const Icon=step.icon;
          const active=selected.id===step.id;
          return <li key={step.id} className="relative pb-2 last:pb-0">
            <span className={`absolute -left-[1.57rem] top-3 h-3 w-3 border-2 border-white ${active?"bg-cyan-500":"bg-slate-400"}`} aria-hidden="true"/>
            <button type="button" aria-pressed={active} onClick={()=>setSelected(step)} className={`flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${active?"bg-blue-900 text-white shadow-sm":"bg-slate-100 text-slate-800 hover:bg-blue-50 hover:text-blue-900"}`}>
              <span className="grid h-7 w-7 shrink-0 place-items-center bg-white/15 text-current"><Icon size={16}/></span>
              <span className="flex-1 text-sm font-semibold">{step.label}</span>
              <span className="text-[10px] font-semibold opacity-75">{index+1}</span>
            </button>
            {index<flow.length-1&&<ArrowDown className="ml-3 mt-0.5 text-slate-400" size={14} aria-hidden="true"/>}
          </li>;
        })}
      </ol>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
        <Link href="/complaints" className="border border-slate-200 bg-stone-100 px-4 py-3 hover:border-blue-500 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700">
          <span className="block font-semibold text-slate-900">Customer complaints</span><span className="mt-1 block text-xs text-slate-600">Customer issue intake and follow-up</span>
        </Link>
        {canOpenWorkspace("/orders",role)&&<Link href="/operations?view=trace" className="border border-slate-200 bg-stone-100 px-4 py-3 hover:border-blue-500 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700">
          <span className="block font-semibold text-slate-900">Order & batch trace</span><span className="mt-1 block text-xs text-slate-600">Connect checks, repair history and dispatch to the order.</span>
        </Link>}
        <div className="hidden items-center text-slate-400 lg:flex" aria-hidden="true"><ArrowRight size={16}/><span className="h-px w-5 bg-slate-300"/></div>
      </div>
    </div>

    <div className="mx-4 mb-4 grid gap-3 border border-blue-100 bg-blue-50 p-4 sm:grid-cols-[1fr_auto] sm:items-center lg:mx-6">
      <div className="flex items-start gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center bg-white text-blue-900"><SelectedIcon size={19}/></span>
        <div><p className="text-sm font-bold text-slate-900">{selected.label}</p><p className="mt-1 text-sm text-slate-600">{selected.text}</p></div>
      </div>
      <Link href={selected.href} className="inline-flex min-h-10 items-center justify-center gap-2 border border-blue-900 bg-white px-4 py-2 text-sm font-semibold text-blue-900 hover:bg-blue-100">{selected.cta}<ArrowRight size={16}/></Link>
    </div>

    <div className="border-t border-slate-200 px-4 py-3 sm:px-6">
      <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Shared workspace tools</p>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
        {platformTools.map(tool=>{const Icon=tool.icon;return <Link key={tool.label} href={tool.href} className="group border border-slate-200 p-3 hover:border-blue-500 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700">
          <span className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Icon size={16} className="text-blue-800"/>{tool.label}</span><span className="mt-1 block text-xs leading-relaxed text-slate-600">{tool.description}</span>
        </Link>;})}
      </div>
    </div>
  </section>;
}
