'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { SearchSelect } from '@/components/SearchSelect';

type Category = { id:string; name:string; code:string };
type Product = { id:string; name:string; sku:string; category_id:string };
type Template = Record<string, string | number | boolean | null>;
const field = 'min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none';
const stages = ['inline','midline','final','raw_material','component','white_goods'];

export default function QCConfigPage() {
  const [catalog,setCatalog] = useState<{categories:Category[];products:Product[]}|null>(null);
  const [categoryId,setCategoryId] = useState('');
  const [stage,setStage] = useState('inline');
  const [kind,setKind] = useState<'photo'|'test'>('photo');
  const [templates,setTemplates] = useState<{photos:Template[];tests:Template[]}>({photos:[],tests:[]});
  const [error,setError] = useState('');
  const [success,setSuccess] = useState('');
  const [busy,setBusy] = useState(false);
  const [revision,setRevision] = useState(0);
  const [adding,setAdding] = useState(false);
  const [editing,setEditing] = useState<Template|null>(null);
  const old=(k:string)=>editing?.[k]===null||editing?.[k]===undefined?'':String(editing[k]);
  const edit=(t:Template,what:'photo'|'test')=>{setKind(what);setEditing(t);setAdding(true);window.scrollTo({top:0,behavior:'smooth'});};

  useEffect(() => {
    fetch('/api/qc/config?catalog=1').then(async r => {const v=await r.json();if(!r.ok)throw new Error(v.error);return v;})
      .then(v => {setCatalog(v);setCategoryId(current=>current||v.categories[0]?.id||'');})
      .catch(e=>setError(String(e)));
  },[]);
  useEffect(() => {
    if(!categoryId)return;
    const controller=new AbortController();
    fetch(`/api/qc/config?${new URLSearchParams({manage:'1',categoryId,stage})}`,{signal:controller.signal})
      .then(async r=>{const v=await r.json();if(!r.ok)throw new Error(v.error);return v;})
      .then(setTemplates).catch(e=>{if(!controller.signal.aborted)setError(String(e));});
    return ()=>controller.abort();
  },[categoryId,stage,revision]);

  async function save(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();if(busy)return;
    setBusy(true);setError('');setSuccess('');
    const form=e.currentTarget;
    const values=new FormData(form);
    const base={type:kind,categoryId,stage,code:String(values.get('code')||'').trim(),
      required:values.get('required')==='on'};
    const payload=kind==='photo' ? {...base,label:values.get('label'),guideText:values.get('guideText'),
      aspectWidth:Number(values.get('aspectWidth')),aspectHeight:Number(values.get('aspectHeight')),
      active:values.get('active')==='on'} : {...base,title:values.get('title'),method:values.get('method'),
      equipment:values.get('equipment'),unit:values.get('unit'),
      minValue:values.get('minValue')===''?undefined:Number(values.get('minValue')),
      maxValue:values.get('maxValue')===''?undefined:Number(values.get('maxValue')),
      acceptanceCriteria:values.get('acceptanceCriteria'),published:values.get('published')==='on'};
    try {
      const response=await fetch('/api/qc/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const result=await response.json();if(!response.ok)throw new Error(result.error||'Could not save configuration.');
      setSuccess(`Version ${result.config.version} saved for ${base.code}.`);form.reset();setAdding(false);setEditing(null);setRevision(v=>v+1);
    } catch(e){setError(String(e));} finally{setBusy(false);}
  }

  return <main className="mx-auto max-w-5xl space-y-6 p-4 pb-24 sm:p-8">
    <header className="space-y-2"><Link href="/" className="text-sm font-medium text-blue-700 underline">← Dashboard</Link>
      <h1 className="text-2xl font-bold text-slate-900 sm:text-3xl">QC photo and test setup</h1>
      <p className="text-sm text-slate-600">Set approved photo views and test procedures by product category and inspection stage. Each save creates a new version.</p></header>
    <nav aria-label="Quality workspaces" className="flex flex-wrap gap-2 text-sm">
      <Link href="/complaints" className="rounded-lg border bg-white px-3 py-2">Complaints</Link>
      <Link href="/quality" className="rounded-lg border bg-white px-3 py-2">CAPA and analytics</Link>
      <Link href="/qc/tests" className="rounded-lg border bg-white px-3 py-2">Record test results</Link>
    </nav>
    {error&&<p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-800">{error}</p>}
    {success&&<p role="status" className="rounded-lg border border-green-300 bg-green-50 p-3 text-green-800">{success}</p>}
    {!catalog&&<p>Loading categories…</p>}
    {catalog&&<><section className="grid gap-4 rounded-2xl border bg-white p-4 shadow-sm sm:grid-cols-2 sm:p-6">
      <SearchSelect label="Product category" value={categoryId} onChange={setCategoryId} placeholder="Search category or SKU"
        options={catalog.categories.map(c=>({value:c.id,label:c.name+" ("+c.code+")",
          keywords:catalog.products.filter(p=>p.category_id===c.id).map(p=>p.sku+" "+p.name).join(" ")}))}/>
      <label className="text-sm font-medium">Inspection stage<select className={field} value={stage} onChange={e=>setStage(e.target.value)}>
        {stages.map(s=><option key={s} value={s}>{s.replaceAll('_',' ')}</option>)}</select></label>
      {!catalog.categories.length&&<p className="text-sm text-amber-700 sm:col-span-2">Create a product category before setting photo or test rules.</p>}
    </section>
    <Link href="/qc/checklists" className="inline-block border border-blue-700 px-4 py-2 text-blue-700">Manage product checklists</Link>
    <section className="rounded-2xl border bg-white p-4 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><div>
        <h2 className="text-lg font-semibold">Configuration editor</h2>
        <p className="text-sm text-slate-600">Add a version for the selected category and stage.</p></div>
        <button type="button" disabled={!categoryId} onClick={()=>{setEditing(null);setAdding(!adding);}}
          className="rounded-lg bg-qa-navy px-4 py-2 font-semibold text-white disabled:opacity-50">{adding?'Close editor':'Add version'}</button></div>
      {adding&&<>
      <div className="mt-3 flex gap-2" role="group" aria-label="Configuration type">
        <button type="button" aria-pressed={kind==='photo'} disabled={!!editing} onClick={()=>setKind('photo')} className={`min-h-11 rounded-xl px-4 ${kind==='photo'?'bg-blue-700 text-white':'border'}`}>Photo view</button>
        <button type="button" aria-pressed={kind==='test'} disabled={!!editing} onClick={()=>setKind('test')} className={`min-h-11 rounded-xl px-4 ${kind==='test'?'bg-blue-700 text-white':'border'}`}>Test procedure</button>
      </div>
      <form key={kind+String(editing?.id||"")} onSubmit={save} className="mt-5 grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-medium">Code<input name="code" defaultValue={old(kind==="photo"?"photo_code":"test_code")} readOnly={!!editing} required maxLength={50} className={field} placeholder="Approved reference code" /></label>
        {kind==='photo'?<>
          <label className="text-sm font-medium">View label<input name="label" defaultValue={old("label")} required className={field} /></label>
          <label className="text-sm font-medium sm:col-span-2">Photo guidance<textarea name="guideText" defaultValue={old("guide_text")} required rows={3} className={field} /></label>
          <label className="text-sm font-medium">Frame width ratio<input name="aspectWidth" defaultValue={old("aspect_width")} type="number" min={1} max={100} required className={field} /></label>
          <label className="text-sm font-medium">Frame height ratio<input name="aspectHeight" defaultValue={old("aspect_height")} type="number" min={1} max={100} required className={field} /></label>
          <label className="flex items-center gap-2 text-sm"><input name="active" type="checkbox" defaultChecked={editing?!!editing.active:true} />Active</label>
        </>:<>
          <label className="text-sm font-medium">Title<input name="title" defaultValue={old("title")} required className={field} /></label>
          <label className="text-sm font-medium sm:col-span-2">Method<textarea name="method" defaultValue={old("method")} required rows={3} className={field} /></label>
          <label className="text-sm font-medium">Equipment<input name="equipment" defaultValue={old("equipment")} className={field} /></label>
          <label className="text-sm font-medium">Unit<input name="unit" defaultValue={old("unit")} className={field} /></label>
          <label className="text-sm font-medium">Minimum (optional)<input name="minValue" defaultValue={old("min_value")} type="number" step="any" className={field} /></label>
          <label className="text-sm font-medium">Maximum (optional)<input name="maxValue" defaultValue={old("max_value")} type="number" step="any" className={field} /></label>
          <label className="text-sm font-medium sm:col-span-2">Acceptance criteria<textarea name="acceptanceCriteria" defaultValue={old("acceptance_criteria")} required rows={3} className={field} /></label>
          <label className="flex items-center gap-2 text-sm"><input name="published" type="checkbox" defaultChecked={!!editing?.published} />Publish for inspectors</label>
        </>}
        <label className="flex items-center gap-2 text-sm"><input name="required" type="checkbox" defaultChecked={!!editing?.required} />Required before submission</label>
        <button disabled={busy||!categoryId} className="min-h-12 rounded-xl bg-slate-900 px-5 py-3 font-semibold text-white disabled:opacity-50 sm:col-span-2">{busy?'Saving…':'Save new version'}</button>
      </form>
      </>}
    </section>
    <section className="grid gap-4 md:grid-cols-2"><div className="rounded-2xl border bg-white p-4 sm:p-6"><h2 className="text-lg font-semibold">Photo views</h2>
      <div className="mt-3 space-y-2">{templates.photos.map(t=><article key={String(t.id)} className="rounded-xl border p-3 text-sm"><strong>{String(t.label)}</strong> · v{String(t.version)} <button type="button" className="link" onClick={()=>edit(t,"photo")}>Edit</button><p className="text-slate-600">{String(t.photo_code)} · {t.required?'Required':'Optional'} · {t.active?'Active':'Inactive'}</p><p>{String(t.guide_text)}</p></article>)}
        {!templates.photos.length&&<p className="text-sm text-slate-500">No photo views configured.</p>}</div></div>
      <div className="rounded-2xl border bg-white p-4 sm:p-6"><h2 className="text-lg font-semibold">Test procedures</h2>
      <div className="mt-3 space-y-2">{templates.tests.map(t=><article key={String(t.id)} className="rounded-xl border p-3 text-sm"><strong>{String(t.title)}</strong> · v{String(t.version)} <button type="button" className="link" onClick={()=>edit(t,"test")}>Edit</button><p className="text-slate-600">{String(t.test_code)} · {t.required?'Required':'Optional'} · {t.published?'Published':'Draft'}</p><p>{String(t.acceptance_criteria)}</p></article>)}
        {!templates.tests.length&&<p className="text-sm text-slate-500">No tests configured.</p>}</div></div></section>
    </>}
  </main>;
}
