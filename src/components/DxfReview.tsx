"use client";

import { useState } from "react";
import type { DxfPreview } from "@/lib/cad/dxf";

const characteristics = ["straightness", "flatness", "circularity", "cylindricity", "parallelism",
  "perpendicularity", "angularity", "position", "line profile", "surface profile", "circular run-out", "total run-out"] as const;
type Annotation = { feature: string; characteristic: typeof characteristics[number]; tolerance: number; datums: string };
type Review = { length: number | null; width: number | null; height: number | null; note: string; reviewedAt?: string; annotations?: Annotation[] };
type Catalog = { length: number | null; width: number | null; height: number | null; tolerance: number | string | null };

function DrawingPlot({ data }: { data: DxfPreview }) {
  const b = data.bounds;
  if (!b || !data.shapes.length) return <p>No supported geometry found.</p>;
  const size = Math.max(b.maxX-b.minX, b.maxY-b.minY, 0.001);
  const pad = size * 0.05;
  const arcPoint = (x:number,y:number,r:number,a:number) => [x+r*Math.cos(a*Math.PI/180), y+r*Math.sin(a*Math.PI/180)];
  return <svg role="img" aria-label="DXF geometry preview" className="w-full h-64 border border-slate-300 bg-white"
    viewBox={`${b.minX-pad} ${-b.maxY-pad} ${b.maxX-b.minX+2*pad} ${b.maxY-b.minY+2*pad}`}>
    <g transform="scale(1,-1)" stroke="#235da4" strokeWidth={size/500} fill="none">
      {data.shapes.map((s,i) => {
        if(s.kind==="line") return <line key={i} x1={s.x} y1={s.y} x2={s.x2} y2={s.y2}/>;
        if(Math.abs(s.end-s.start)>=359.999) return <circle key={i} cx={s.x} cy={s.y} r={s.r}/>;
        const a=arcPoint(s.x,s.y,s.r,s.start), z=arcPoint(s.x,s.y,s.r,s.end);
        const sweep=((s.end-s.start)%360+360)%360;
        return <path key={i} d={`M ${a[0]} ${a[1]} A ${s.r} ${s.r} 0 ${sweep>180?1:0} 1 ${z[0]} ${z[1]}`}/>;
      })}
    </g>
  </svg>;
}

export function DxfReview({ url, catalog, previousReview }: { url: string; catalog: Catalog; previousReview?: unknown }) {
  const [open,setOpen] = useState(false);
  const [data,setData] = useState<DxfPreview|null>(null);
  const [review,setReview] = useState<Review|null>(null);
  const [values,setValues] = useState({length:"",width:"",height:"",note:""});
  const [annotations,setAnnotations] = useState<Annotation[]>([]);
  const [canReview,setCanReview] = useState(false);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  async function toggle() {
    setOpen(!open);
    if(open || data) return;
    setBusy(true); setError("");
    try {
      const r=await fetch(url+"?preview=dxf",{cache:"no-store"}); const j=await r.json();
      if(!r.ok) throw new Error(j.error || "Preview unavailable.");
      setData(j.preview); setCanReview(!!j.canReview); setReview(j.review);
      setAnnotations(j.review?.annotations || []);
      if(j.review) setValues({length:j.review.length?.toString()||"",width:j.review.width?.toString()||"",height:j.review.height?.toString()||"",note:j.review.note||""});
    } catch(e) { setError(e instanceof Error?e.message:"Preview unavailable."); }
    finally { setBusy(false); }
  }
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    const num=(v:string)=>v.trim()?Number(v):null;
    try {
      const r=await fetch(url,{method:"PATCH",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({length:num(values.length),width:num(values.width),height:num(values.height),note:values.note,annotations})});
      const j=await r.json(); if(!r.ok) throw new Error(j.error || "Review could not be saved.");
      setReview(j.review);
    } catch(e) { setError(e instanceof Error?e.message:"Review could not be saved."); }
    finally { setBusy(false); }
  }
  const compare=(actual:number|null, expected:number|null) => {
    if(actual==null || expected==null) return "Unverified";
    const tol=catalog.tolerance == null ? NaN : Number(catalog.tolerance);
    if(!Number.isFinite(tol) || tol<0) return "No catalog tolerance";
    return Math.abs(actual-expected)<=tol ? "Within catalog tolerance" : "Outside catalog tolerance";
  };
  const previous = previousReview && typeof previousReview === "object" ? previousReview as Partial<Review> : null;
  return <div className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/40 p-3">
    <button type="button" onClick={toggle} className="font-semibold text-blue-700">{open?"Close":"Open"} DXF preview & dimension review</button>
    {open && <>
      {busy && <p>Loading…</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {data && <>
        <DrawingPlot data={data}/>
        <p>Drawing units: {data.units}</p>
        {data.bounds && <p>Approximate XY bounds: {(data.bounds.maxX-data.bounds.minX).toFixed(2)} × {(data.bounds.maxY-data.bounds.minY).toFixed(2)} {data.units}. These are not product dimensions.</p>}
        {data.bounds && data.mmPerUnit != null && <p className="text-slate-600">
          XY extents in mm: {((data.bounds.maxX-data.bounds.minX)*data.mmPerUnit).toFixed(2)} × {((data.bounds.maxY-data.bounds.minY)*data.mmPerUnit).toFixed(2)}.
          {" "}Catalog L × W: {catalog.length ?? "—"} × {catalog.width ?? "—"} mm. Verify view orientation before comparing.
        </p>}
        <details><summary className="cursor-pointer font-semibold">Stored linear dimensions ({data.dimensions.length})</summary>
          <ul className="list-disc pl-5 max-h-40 overflow-auto">{data.dimensions.slice(0,200).map((d,i)=><li key={i}>
            {d.value} {data.units}{data.mmPerUnit!=null ? ` ≈ ${(d.value*data.mmPerUnit).toFixed(3)} mm` : ""}{d.text && d.text!=="<>" ? ` (text override: ${d.text})` : ""}
          </li>)}</ul>
          {data.dimensions.length>200 && <p>Showing first 200 dimensions.</p>}
        </details>
        {data.warnings.map(w=><p key={w} className="text-amber-800">{w}</p>)}
        {review && <div className="space-y-1">
          <p className="font-semibold">Reviewed dimensions</p>
          {(["length","width","height"] as const).map(k=><p key={k} className="capitalize">{k}: {review[k]??"—"} mm · {compare(review[k],catalog[k])}</p>)}
          <p>{review.note} {review.reviewedAt && `· ${new Date(review.reviewedAt).toLocaleDateString()}`}</p>
          {review.annotations?.map((a,i)=><p key={i}>{a.feature}: {a.characteristic} · {a.tolerance} mm {a.datums && `· Datums: ${a.datums}`}</p>)}
          {previous && <div className="text-slate-600">
            <p className="font-semibold">Changes from previous revision</p>
            {(["length","width","height"] as const).map(k=><p key={k} className="capitalize">
              {k}: {previous[k] ?? "unverified"} → {review[k] ?? "unverified"} mm
            </p>)}
          </div>}
        </div>}
        {canReview && <form onSubmit={save} className="space-y-2">
          <p className="font-semibold">Engineer review · enter verified values in mm</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">{(["length","width","height"] as const).map(k=><label key={k} className="capitalize">{k}
            <input type="number" min="0.000001" step="any" value={values[k]} placeholder="Unverified"
              onChange={e=>setValues({...values,[k]:e.target.value})} className="block w-full rounded border px-2 py-1 bg-white"/>
          </label>)}</div>
          <label className="block">Review note<input required minLength={3} maxLength={1000} value={values.note}
            onChange={e=>setValues({...values,note:e.target.value})} className="block w-full rounded border px-2 py-1 bg-white"/></label>
          <p className="font-semibold">Approved geometric tolerances</p>
          <p className="text-slate-600">Enter only specifications approved on the drawing. These entries require engineering verification.</p>
          {annotations.map((a,i)=><div key={i} className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded border p-2">
            <label>Feature reference<input required value={a.feature} maxLength={100} onChange={e=>setAnnotations(annotations.map((v,k)=>k===i?{...v,feature:e.target.value}:v))} className="block w-full rounded border bg-white px-2 py-1"/></label>
            <label>Characteristic<select value={a.characteristic} onChange={e=>setAnnotations(annotations.map((v,k)=>k===i?{...v,characteristic:e.target.value as Annotation["characteristic"]}:v))} className="block w-full rounded border bg-white px-2 py-1">
              {characteristics.map(c=><option key={c}>{c}</option>)}</select></label>
            <label>Tolerance (mm)<input required type="number" min="0.000001" step="any" value={a.tolerance || ""} onChange={e=>setAnnotations(annotations.map((v,k)=>k===i?{...v,tolerance:Number(e.target.value)}:v))} className="block w-full rounded border bg-white px-2 py-1"/></label>
            <label>Datums, if specified<input value={a.datums} maxLength={50} onChange={e=>setAnnotations(annotations.map((v,k)=>k===i?{...v,datums:e.target.value}:v))} className="block w-full rounded border bg-white px-2 py-1"/></label>
            <button type="button" onClick={()=>setAnnotations(annotations.filter((_,k)=>k!==i))} className="text-red-700">Remove</button>
          </div>)}
          <button type="button" disabled={annotations.length>=50} onClick={()=>setAnnotations([...annotations,{feature:"",characteristic:"flatness",tolerance:0,datums:""}])} className="text-blue-700 font-semibold">+ Add approved tolerance</button>
          <button disabled={busy} className="rounded bg-blue-700 text-white px-3 py-2">Save review</button>
        </form>}
      </>}
    </>}
  </div>;
}
