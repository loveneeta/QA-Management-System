"use client";
import { useEffect, useState } from "react";
import { STANDARD_DEFECTS } from "./defect-catalog";

type DefectType = { code:string; category:string; label:string };
export function useDefectTypes() {
  const [types,setTypes]=useState<DefectType[]>([...STANDARD_DEFECTS]);
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/qc/defect-types",{signal:controller.signal}).then(async r=>{
      if(!r.ok) return;
      const j=await r.json(); if(Array.isArray(j.types)) setTypes(j.types);
    }).catch(()=>{});
    return ()=>controller.abort();
  },[]);
  return types;
}
