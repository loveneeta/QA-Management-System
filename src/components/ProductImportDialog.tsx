"use client";

import { useState } from "react";

type ImportRow = {row:number;sku:string;name:string;categoryCode?:string;categoryId?:string|null;status:string;error?:string;changes?:string;warning?:string};
type Result = {kind?:"sizes";rows:ImportRow[];imported:number;counts:{ready:number;existing:number;errors:number}};

/** Problems first, then what changes, then the rest. */
const rank=(r:ImportRow)=>r.error?0:r.warning?1:r.status==="ready"?2:3;
const outcome=(row:ImportRow)=><>{row.error?<span className="text-red-700">{row.error}</span>:row.changes||row.status}{row.warning&&<strong className="block text-amber-800">{row.warning}</strong>}</>;

export function ProductImportDialog({onClose,onImported}:{onClose:()=>void;onImported:(message:string)=>Promise<void>}) {
  const [file,setFile]=useState<File|null>(null);
  const [result,setResult]=useState<Result|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  async function upload(commit:boolean) {
    if(!file)return;
    setBusy(true);setError("");
    try {
      const form=new FormData();form.set("file",file);if(commit)form.set("commit","true");
      const response=await fetch("/api/products/import",{method:"POST",body:form});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||"Could not read spreadsheet.");
      setResult(data);
      if(commit){if(data.imported>0){await onImported(`${data.imported} ${data.imported===1?"product":"products"} ${data.kind==="sizes"?"updated":"added"}.`);onClose();}else setError("Nothing was saved.");}
    } catch(e){setError(e instanceof Error?e.message:"Import failed.");}
    finally {setBusy(false);}
  }
  return <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/50 p-3">
    <section role="dialog" aria-modal="true" aria-labelledby="product-import-title"
      className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto border bg-white p-4 sm:p-6">
      <h2 id="product-import-title" className="text-xl font-bold">Import products from Excel</h2>
      <div className="mt-2 space-y-2 text-sm text-slate-600"><p><strong>To add new products:</strong> download the template, fill one product per row and choose it below. Item numbers that already exist are skipped.</p>
        <p><strong>To fill in sizes:</strong> choose your filled size sheet below. Empty cells change nothing.</p><p>You see everything first. Nothing is saved until you confirm.</p></div>
      <button type="button" className="mt-3 border px-4 py-2 text-sm font-semibold text-blue-700"
        onClick={async()=>{
          try {
            const response=await fetch("/api/products/import");
            if(!response.ok)throw new Error("Could not download template.");
            const url=URL.createObjectURL(await response.blob());
            const link=document.createElement("a");link.href=url;link.download="product-import-template.xlsx";
            link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
          } catch(e){setError(e instanceof Error?e.message:"Could not download template.");}
        }}>Download Excel template</button>
      <label className="mt-4 block text-sm font-semibold">Excel file (.xlsx)
        <input className="mt-1 block w-full border p-2" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={e=>{setFile(e.target.files?.[0]||null);setResult(null);setError("");}}/>
      </label>
      {error&&<p role="alert" className="mt-3 border border-red-300 bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      {result&&<div className="mt-4 space-y-2 text-sm">
        <p role="status" className="font-semibold">{result.counts.ready} {result.kind==="sizes"?"to update":"ready"} · {result.counts.existing} {result.kind==="sizes"?"without changes":"already exist"} · {result.counts.errors} {result.counts.errors===1?"problem":"problems"}
          {result.imported>0?` · ${result.imported} imported`:""}</p>
        <div className="max-h-64 overflow-auto border">
          <table className="w-full text-left"><thead className="sticky top-0 bg-slate-100"><tr>
            <th className="p-2">Row</th><th className="p-2">SKU</th><th className="p-2">{result.kind==="sizes"?"Product and what changes":"Product"}</th>{result.kind!=="sizes"&&<th className="p-2">Category</th>}{result.kind!=="sizes"&&<th className="p-2">Status</th>}
          </tr></thead><tbody>{[...result.rows].sort((a,b)=>rank(a)-rank(b)).slice(0,200).map(row=><tr key={row.row} className="border-t">
            <td className="p-2">{row.row}</td><td className="p-2">{row.sku}</td><td className="p-2">{row.name}{result.kind==="sizes"&&<span className="block text-slate-600">{outcome(row)}</span>}</td>
            {result.kind!=="sizes"&&<td className="p-2">{row.categoryCode||"—"}{row.categoryCode&&!row.categoryId?" · new":""}</td>}
            {result.kind!=="sizes"&&<td className="p-2">{outcome(row)}</td>}
          </tr>)}</tbody></table>
        </div>
        {result.rows.length>200&&<p className="text-slate-600">Showing 200 of {result.rows.length.toLocaleString("en-IN")} rows, errors first. All of them are imported.</p>}
      </div>}
      {!!result?.counts.errors&&<p className="alert is-warn mt-3">Correct the problems in Excel, save, and choose the file again. Nothing has been saved.</p>}
      <div className="mt-5 flex flex-wrap justify-end gap-2 border-t pt-4">
        <button type="button" className="border px-4 py-2" onClick={onClose}>Close</button>
        <button type="button" className="border px-4 py-2" disabled={!file||busy} onClick={()=>void upload(false)}>{busy?"Reading…":"Preview"}</button>
        <button type="button" className="bg-qa-navy px-4 py-2 text-white disabled:opacity-50"
          disabled={!result||result.counts.ready===0||result.counts.errors>0||busy}
          onClick={()=>void upload(true)}>{result?.kind==="sizes"?"Update":"Import"} {result?.counts.ready||0} products</button>
      </div>
    </section>
  </div>;
}
