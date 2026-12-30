"use client";
import { useReportWebVitals } from "next/web-vitals";
export function WorkspaceVitals() {
 useReportWebVitals(metric=>{
  if(process.env.NEXT_PUBLIC_ENABLE_WORKSPACE_VITALS!=="true")return;
  const path=window.location.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi,":id");
  if(path==="/login")return;
  const body=JSON.stringify({name:metric.name,value:metric.value,path});
  navigator.sendBeacon('/api/system/vitals',new Blob([body],{type:'application/json'}));
 });
 return null;
}
