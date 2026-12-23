"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ComplaintCamera } from "./ComplaintCamera";
import { Camera, Image as ImageIcon, X } from "lucide-react";

export function PhotoEvidencePicker({ files, onChange }: { files:File[]; onChange:(files:File[])=>void }) {
  const camera=useRef<HTMLInputElement>(null);
  const gallery=useRef<HTMLInputElement>(null);
  const [previews,setPreviews]=useState<string[]>([]);
  const [error,setError]=useState("");
  const [active,setActive]=useState<number|null>(null);
  const [cameraOpen,setCameraOpen]=useState(false);
  const closeCamera=useCallback(()=>setCameraOpen(false),[]);
  useEffect(()=>{
    const urls=files.map(file=>URL.createObjectURL(file));
    setPreviews(urls);
    return()=>urls.forEach(url=>URL.revokeObjectURL(url));
  },[files]);
  useEffect(()=>{
    if(active===null)return;
    const key=(e:KeyboardEvent)=>{if(e.key==="Escape")setActive(null);};
    window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);
  },[active]);
  function add(incoming:FileList|File[]|null) {
    if(!incoming?.length)return;
    const next=[...files,...Array.from(incoming)];
    if(next.length>5 || next.some(f=>f.size>3*1024*1024 || !["image/jpeg","image/png","image/webp"].includes(f.type)) ||
      next.reduce((n,f)=>n+f.size,0)>12*1024*1024) {
      setError("Add up to 5 JPEG, PNG or WebP photos, 3 MB each and 12 MB total.");return;
    }
    setError("");onChange(next);
  }
  return <section className="complaint-photo-picker">
    <div><h3 className="font-semibold text-slate-900">Evidence photos *</h3>
      <p className="text-sm text-slate-600">Take a photo or select existing images. Add 1–5 photos, up to 3 MB each.</p></div>
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={files.length>=5} onClick={()=>setCameraOpen(true)} className="photo-action primary-photo-action">
        <Camera size={18}/> Take photo</button>
      <button type="button" disabled={files.length>=5} onClick={()=>gallery.current?.click()} className="photo-action">
        <ImageIcon size={18}/> Choose photos</button>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden
        onChange={e=>{add(e.target.files);e.target.value="";}}/>
      <input ref={gallery} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden
        onChange={e=>{add(e.target.files);e.target.value="";}}/>
    </div>
    {cameraOpen&&<ComplaintCamera onClose={closeCamera} onCapture={file=>{add([file]);setCameraOpen(false);}}
      onDevicePicker={()=>{setCameraOpen(false);camera.current?.click();}}/>}
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    {!!files.length&&<div className="complaint-photo-grid">{files.map((file,i)=><div key={i} className="complaint-photo-item">
      <button type="button" onClick={()=>setActive(i)} aria-label={`Preview photo ${i+1}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {previews[i]&&<img src={previews[i]} alt={file.name}/>}
        <span>Photo {i+1} · Preview</span>
      </button>
      <button type="button" className="remove-photo" aria-label={`Remove photo ${i+1}`} onClick={()=>{onChange(files.filter((_,k)=>k!==i));setActive(null);}}><X size={16}/></button>
    </div>)}</div>}
    {active!==null&&previews[active]&&<div className="evidence-overlay" role="dialog" aria-modal="true" aria-label="Photo preview" onClick={()=>setActive(null)}>
      <div className="evidence-dialog" onClick={e=>e.stopPropagation()}>
        <div className="flex items-center justify-between"><strong>Photo {active+1}</strong>
          <button type="button" autoFocus onClick={()=>setActive(null)} aria-label="Close preview"><X size={18}/></button></div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={previews[active]} alt={files[active]?.name||"Photo preview"}/>
      </div>
    </div>}
  </section>;
}
