"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, ClipboardCheck, Factory, FileSearch, PackageCheck, ShieldAlert, TrendingUp } from "lucide-react";

const stages = [
  { id: "supplier", label: "Supplier & hardware", note: "Record sourcing, supplier and incoming hardware checks.", href: "/manufacturing", action: "Open manufacturing", icon: PackageCheck },
  { id: "product", label: "Product & order", note: "Register product specifications, then connect them to a production order.", href: "/orders", action: "View production orders", icon: Factory },
  { id: "inprocess", label: "In-process QC", note: "Start first-piece inline checks and continue with midline sampling.", href: "/qc/inline", action: "Open inline QC", icon: ClipboardCheck },
  { id: "final", label: "Final QC & dispatch", note: "Review finished goods, record final acceptance and move eligible quantity to dispatch.", href: "/workspace/final_qc", action: "Open final QC", icon: CheckCircle2 },
  { id: "capa", label: "Investigation & CAPA", note: "Track suspected and confirmed causes, owners, actions and before/after evidence.", href: "/quality#capa", action: "Review CAPA tickets", icon: FileSearch },
  { id: "verify", label: "Effectiveness & trends", note: "Check recurring defects, floor trends and whether corrective actions held.", href: "/quality#analytics", action: "Open quality analytics", icon: TrendingUp },
];

const sharedTools = [
  { label: "Product drawings", detail: "Keep engineering references with the product record.", href: "/products" },
  { label: "Work & traceability", detail: "Search order history, inspection checkpoints and prior repairs.", href: "/operations?view=trace" },
  { label: "Complaints", detail: "Capture and follow up on customer quality issues.", href: "/complaints" },
  { label: "Quality setup", detail: "Manage defect types and photo or test configuration.", href: "/qc/config" },
];

export function QualityOperationsMap() {
  const [selected, setSelected] = useState(stages[0]);
  const SelectedIcon = selected.icon;

  return <section className="overflow-hidden border border-slate-200 bg-white" aria-labelledby="quality-flow-title">
    <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-blue-800">Connected quality workflow</p>
        <h2 id="quality-flow-title" className="mt-1 text-lg font-bold text-slate-900">From incoming materials to verified corrective action</h2>
      </div>
      <Link href="/manufacturing" className="inline-flex min-h-10 items-center justify-center gap-2 border border-blue-800 bg-blue-800 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-900">
        Open production flow <ArrowRight size={16}/>
      </Link>
    </div>

    <ol className="grid gap-2 p-3 sm:grid-cols-2 sm:p-4 lg:grid-cols-3 xl:grid-cols-6" aria-label="Quality workflow steps">
      {stages.map((stage,index)=>{
        const Icon=stage.icon;
        const active=selected.id===stage.id;
        return <li key={stage.id} className="min-w-0">
          <button type="button" aria-pressed={active} onClick={()=>setSelected(stage)}
            className={`flex h-full min-h-24 w-full items-start gap-3 border p-3 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${active?"border-blue-800 bg-blue-50 ring-1 ring-blue-800":"border-slate-200 bg-white hover:border-blue-400 hover:bg-slate-50"}`}>
            <span className={`grid h-9 w-9 shrink-0 place-items-center ${active?"bg-blue-800 text-white":"bg-slate-100 text-slate-700"}`}><Icon size={18}/></span>
            <span className="min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wide text-slate-500">Step {index+1}</span><span className="mt-1 block text-sm font-semibold leading-snug text-slate-900">{stage.label}</span></span>
          </button>
        </li>;
      })}
    </ol>

    <div className="mx-3 mb-3 grid gap-3 border border-blue-100 bg-blue-50/60 p-4 sm:mx-4 sm:mb-4 sm:grid-cols-[1fr_auto] sm:items-center">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center bg-white text-blue-800"><SelectedIcon size={19}/></span>
        <div><p className="text-sm font-bold text-slate-900">{selected.label}</p><p className="mt-1 max-w-3xl text-sm text-slate-600">{selected.note}</p></div>
      </div>
      <Link href={selected.href} className="inline-flex min-h-10 items-center justify-center gap-2 border border-blue-800 bg-white px-4 py-2 text-sm font-semibold text-blue-900 hover:bg-blue-100">
        {selected.action}<ArrowRight size={16}/>
      </Link>
    </div>

    <div className="border-t border-slate-200 px-4 py-3 sm:px-6">
      <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500"><ShieldAlert size={15}/> Shared quality tools</div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {sharedTools.map(tool=><Link key={tool.label} href={tool.href} className="group border border-slate-200 p-3 hover:border-blue-500 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700">
          <span className="flex items-center justify-between gap-2 text-sm font-semibold text-slate-900">{tool.label}<ArrowRight size={15} className="text-blue-800 transition-transform group-hover:translate-x-0.5"/></span>
          <span className="mt-1 block text-xs leading-relaxed text-slate-600">{tool.detail}</span>
        </Link>)}
      </div>
    </div>
  </section>;
}
