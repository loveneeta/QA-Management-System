"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";

export function ComplaintEvidenceGallery({ ids, title }: { ids: string[]; title?: string }) {
  const [index,setIndex]=useState<number|null>(null);
  useEffect(()=>{
    if(index===null)return;
    function key(e:KeyboardEvent) {
      if(e.key==="Escape")setIndex(null);
      if(e.key==="ArrowRight")setIndex(i=>i===null?null:(i+1)%ids.length);
      if(e.key==="ArrowLeft")setIndex(i=>i===null?null:(i+ids.length-1)%ids.length);
    }
    window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);
  },[index,ids.length]);
  if(!ids.length)return null;
  const src=(id:string)=>"/api/complaints/evidence/"+id+"/view";
  return <div className="complaint-gallery">
    {title !== "" && <p className="text-sm font-semibold">{title || `Evidence photos (${ids.length})`}</p>}
    <div className="photo-previews">{ids.map((id,i)=><button type="button" key={id} onClick={()=>setIndex(i)} aria-label={"View evidence photo "+(i+1)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src(id)} alt={"Evidence "+(i+1)} loading="lazy"/><span>Photo {i+1}</span>
    </button>)}</div>
    {index!==null&&<div className="evidence-overlay" role="dialog" aria-modal="true" aria-label="Evidence photo viewer" onClick={()=>setIndex(null)}>
      <div className="evidence-dialog" onClick={e=>e.stopPropagation()}>
        <div className="flex items-center justify-between"><strong>Photo {index+1} of {ids.length}</strong>
          <button autoFocus type="button" aria-label="Close photo viewer" onClick={()=>setIndex(null)}><X size={20}/></button></div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src(ids[index])} alt={"Evidence "+(index+1)}/>
        {ids.length>1&&<div className="flex justify-between">
          <button type="button" onClick={()=>setIndex((index+ids.length-1)%ids.length)}><ChevronLeft size={18}/> Previous</button>
          <button type="button" onClick={()=>setIndex((index+1)%ids.length)}>Next <ChevronRight size={18}/></button>
        </div>}
      </div>
    </div>}
  </div>;
}
