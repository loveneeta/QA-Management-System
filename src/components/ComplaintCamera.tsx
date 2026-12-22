"use client";
import { useEffect, useRef, useState } from "react";
export function ComplaintCamera({onCapture,onClose,onDevicePicker}:{
  onCapture:(file:File)=>void;onClose:()=>void;onDevicePicker:()=>void;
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
  canvas.getContext("2d")?.drawImage(v,0,0,canvas.width,canvas.height);
  canvas.toBlob(blob=>{if(blob)onCapture(new File([blob],`complaint-${Date.now()}.jpg`,{type:"image/jpeg"}));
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
