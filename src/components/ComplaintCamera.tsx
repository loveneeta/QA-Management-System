"use client";
import { useEffect, useRef, useState } from "react";
export function ComplaintCamera({onCapture,onClose,onDevicePicker,order,sku,defect}:{
  onCapture:(file:File)=>void;onClose:()=>void;onDevicePicker:()=>void;
  order?:string;sku?:string;defect?:string;
}) {
 const video=useRef<HTMLVideoElement>(null);
 const [ready,setReady]=useState(false),[error,setError]=useState(""),[attempt,setAttempt]=useState(0);
 useEffect(()=>{
  let stream:MediaStream|undefined,closed=false;
  async function start(){
   try {
    if(!navigator.mediaDevices?.getUserMedia)throw Error();
    stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
    if(closed){stream.getTracks().forEach(t=>t.stop());return;}
    if(video.current){video.current.srcObject=stream;await video.current.play();}
   }catch{if(!closed)setError("Camera unavailable. Allow camera access or use the device camera picker.");}
  }
  void start();
  const key=(e:KeyboardEvent)=>{if(e.key==="Escape")onClose();};
  window.addEventListener("keydown",key);
  return()=>{closed=true;stream?.getTracks().forEach(t=>t.stop());window.removeEventListener("keydown",key);};
 },[attempt,onClose]);
 function capture(){
  const v=video.current;if(!v?.videoWidth)return;
  const canvas=document.createElement("canvas");
  const scale=Math.min(1,1920/Math.max(v.videoWidth,v.videoHeight));
  canvas.width=Math.round(v.videoWidth*scale);canvas.height=Math.round(v.videoHeight*scale);
  const ctx=canvas.getContext("2d");if(!ctx)return;
  ctx.drawImage(v,0,0,canvas.width,canvas.height);
  const capturedAt=new Date().toISOString();
  const lines=[`COMPLAINT EVIDENCE · ${capturedAt}`,`ORDER ${order||"Not selected"} · SKU ${sku||"Not selected"}`,
    `DEFECT ${defect||"Not selected"}`];
  const height=lines.length*24+16;ctx.fillStyle="rgba(15,23,42,.82)";ctx.fillRect(0,canvas.height-height,canvas.width,height);
  ctx.fillStyle="#fff";ctx.font=`600 ${Math.max(13,Math.round(canvas.width/72))}px sans-serif`;
  lines.forEach((line,index)=>ctx.fillText(line,14,canvas.height-height+24+index*24,canvas.width-28));
  canvas.toBlob(blob=>{if(blob)onCapture(new File([blob],`complaint-${Date.now()}.jpg`,{type:"image/jpeg",lastModified:Date.parse(capturedAt)}));
    else setError("Could not capture photo. Try again.");},"image/jpeg",0.88);
 }
 return <div className="evidence-overlay" role="dialog" aria-modal="true" aria-label="Complaint camera">
  <div className="evidence-dialog">
   <div className="flex items-center justify-between"><strong>Capture complaint photo</strong>
    <button autoFocus type="button" onClick={onClose}>Close</button></div>
   <video ref={video} autoPlay playsInline muted onLoadedData={()=>setReady(true)}
    className="w-full max-h-[60dvh] bg-slate-900 object-contain"/>
   {error&&<p role="alert" className="text-red-700">{error}</p>}
   <div className="flex flex-wrap gap-2">
    <button type="button" disabled={!ready} onClick={capture} className="bg-blue-700 px-4 py-3 text-white disabled:opacity-50">Capture photo</button>
    {error&&<><button type="button" onClick={()=>{setError("");setReady(false);setAttempt(v=>v+1);}}>Retry camera</button>
    <button type="button" onClick={onDevicePicker}>Use device camera</button></>}
   </div>
  </div>
 </div>;
}
