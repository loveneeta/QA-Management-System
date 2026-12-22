"use client";
import { useEffect, useState } from "react";
type Channel={id:string;phone_number_id:string;enabled:boolean};
export function WhatsAppSettings(){
 const [channels,setChannels]=useState<Channel[]>([]);
 const [configured,setConfigured]=useState(false);
 const [phone,setPhone]=useState("");
 const [message,setMessage]=useState("");
 const [busy,setBusy]=useState(false);
 const [revision,setRevision]=useState(0);
 useEffect(()=>{
   const c=new AbortController();
   fetch('/api/whatsapp/config',{signal:c.signal,cache:'no-store'}).then(async r=>{
     const j=await r.json();if(!r.ok)throw Error(j.error||'Unable to load settings');
     setChannels(j.channels);setConfigured(j.configured);
   }).catch(e=>{if(!c.signal.aborted)setMessage(String(e));});
   return()=>c.abort();
 },[revision]);
 async function save(id:string,enabled:boolean){
   setBusy(true);setMessage('');
   try{
    const r=await fetch('/api/whatsapp/config',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({phoneNumberId:id,enabled})});
    const j=await r.json();if(!r.ok)throw Error(j.error||'Save failed');
    setMessage('Channel saved.');setPhone('');setRevision(v=>v+1);
   }catch(e){setMessage(String(e));}finally{setBusy(false);}
 }
 return <section className="space-y-4 border bg-white p-4">
   <h2 className="text-lg font-semibold">WhatsApp intake</h2>
   <p>{configured?'Server credentials configured.':'Server credentials required before enabling a channel.'}</p>
   <p className="text-sm text-slate-600">Configure the app secret, verification token, access token and Graph version on the server. Set the Meta webhook to /api/whatsapp/webhook. Employees need a unique registered phone number including country code.</p>
   <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();void save(phone,true);}}>
    <label className="flex-1">Business phone number ID<input required pattern="[0-9]{5,30}" value={phone}
      onChange={e=>setPhone(e.target.value)} className="block w-full border px-3 py-2"/></label>
    <button disabled={busy||!configured} className="self-end bg-blue-700 px-4 py-2 text-white">Enable channel</button>
   </form>
   {channels.map(c=><div key={c.id} className="flex flex-wrap justify-between gap-2 border-t pt-2">
     <span>{c.phone_number_id} · {c.enabled?'Enabled':'Disabled'}</span>
     <button disabled={busy||(!c.enabled&&!configured)} onClick={()=>void save(c.phone_number_id,!c.enabled)} className="border px-3 py-1">{c.enabled?'Disable':'Enable'}</button>
   </div>)}
   {message&&<p role="status">{message}</p>}
 </section>;
}
