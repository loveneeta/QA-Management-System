'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { hasPermission } from '@/lib/auth/roles';
import { WorkspaceFrame } from '@/components/WorkspaceFrame';
import { SearchSelect } from '@/components/SearchSelect';

type Inspection = {id:string;inspection_number:string;status:string;stage:string;sku:string;product_name:string;order_number:string;product_id:string};
type Test = {id:string;test_code:string;title:string;method:string;acceptance_criteria:string;unit:string|null;required:boolean;min_value:string|null;max_value:string|null};
type Result = {template_id:string;result:string;measured_value:string|null;observation:string|null};
const field='min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900';

export default function QCTestsPage(){
  const [id,setId]=useState('');const [inspection,setInspection]=useState<Inspection|null>(null);
  const [tests,setTests]=useState<Test[]>([]);const [results,setResults]=useState<Result[]>([]);
  const [error,setError]=useState('');const [success,setSuccess]=useState('');const [busy,setBusy]=useState(false);
  const [choices,setChoices]=useState<Inspection[]>([]);
  const [role,setRole]=useState('');
  useEffect(()=>{
    const selected=new URLSearchParams(window.location.search).get('inspectionId')||'';
    setId(selected);
    fetch('/api/auth/me').then(r=>r.json()).then(j=>setRole(j.user?.roleId||'')).catch(()=>{});
    fetch('/api/qc/inspections?stage=ALL').then(async r=>{
      const j=await r.json();if(!r.ok)throw new Error(j.error||'Could not load inspections.');
      setChoices(j.inspections||[]);
    }).catch(e=>setError(String(e)));
    if(selected) void load(undefined,selected);
    // Load the linked inspection once when entering this page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  async function load(event?:FormEvent, selected=id){event?.preventDefault();setBusy(true);setError('');setSuccess('');
    try{const response=await fetch(`/api/qc/inspections/${encodeURIComponent(selected)}`);const data=await response.json();
      if(!response.ok)throw new Error(data.error||'Inspection not found.');
      const found:Inspection=data.inspection;
      const [configResponse,resultsResponse]=await Promise.all([
        fetch(`/api/qc/config?${new URLSearchParams({inspectionId:found.id})}`),
        fetch(`/api/qc/test-results?${new URLSearchParams({inspectionId:found.id})}`)]);
      const config=await configResponse.json();const saved=await resultsResponse.json();
      if(!configResponse.ok)throw new Error(config.error);if(!resultsResponse.ok)throw new Error(saved.error);
      setInspection(found);setTests(config.tests);setResults(saved.results);
    }catch(e){setInspection(null);setError(String(e));}finally{setBusy(false);}}
  async function save(event:FormEvent<HTMLFormElement>,test:Test){event.preventDefault();if(!inspection)return;setBusy(true);setError('');setSuccess('');
    const values=new FormData(event.currentTarget);
    const payload={inspectionId:inspection.id,templateId:test.id,result:values.get('result'),
      measuredValue:values.get('measuredValue')===''?null:Number(values.get('measuredValue')),
      observation:String(values.get('observation')||'')};
    try{const response=await fetch('/api/qc/test-results',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const data=await response.json();if(!response.ok)throw new Error(data.error||'Test result could not be saved.');
      setSuccess(`${test.title}: ${data.result.result} saved.`);setResults(current=>[...current.filter(item=>item.template_id!==test.id),data.result]);
    }catch(e){setError(String(e));}finally{setBusy(false);}}
  return <WorkspaceFrame><main className="mx-auto max-w-4xl space-y-5 p-4 pb-24 sm:p-8">
    <header><Link href="/" className="text-sm font-medium text-blue-700 underline">← Dashboard</Link>
      <h1 className="mt-2 text-2xl font-bold sm:text-3xl">Record QC tests</h1>
      <p className="text-sm text-slate-600">Open an inspection, follow its approved test method, and save each result before submitting QC.</p></header>
    <nav className="flex flex-wrap gap-2 text-sm">{hasPermission(role,'qc:manage_templates')&&<Link href="/qc/config" className="rounded-lg border bg-white px-3 py-2">Configure procedures</Link>}
      <Link href="/complaints" className="rounded-lg border bg-white px-3 py-2">Complaints</Link></nav>
    <form onSubmit={e=>void load(e)} className="rounded-2xl border bg-white p-4 shadow-sm sm:p-6">
      <SearchSelect label="Inspection" required value={id} onChange={setId} placeholder="Search inspection, order or SKU"
        options={[...(id&&!choices.some(c=>c.id===id)?[{value:id,label:"Linked inspection"}]:[]),
          ...choices.map(c=>({value:c.id,label:c.inspection_number+" · "+c.order_number+" · "+c.sku,keywords:c.product_name+" "+c.stage}))]}/>
      {!choices.length&&<p className="mt-2 text-sm text-slate-600">No inspections available yet. Start an inspection or use its linked test action.</p>}
      <button disabled={busy} className="mt-3 min-h-11 w-full rounded-xl bg-blue-700 px-4 text-white sm:w-auto">{busy?'Loading…':'Open inspection'}</button></form>
    {error&&<p role="alert" className="rounded-xl border border-red-300 bg-red-50 p-3 text-red-800">{error}</p>}
    {success&&<p role="status" className="rounded-xl border border-green-300 bg-green-50 p-3 text-green-800">{success}</p>}
    {inspection&&<><section className="rounded-2xl border bg-white p-4 sm:p-6"><h2 className="text-lg font-bold">{inspection.inspection_number}</h2>
      <p className="text-sm">{inspection.order_number} · {inspection.product_name} ({inspection.sku})</p>
      <p className="mt-1 text-sm text-slate-600">{inspection.stage.replaceAll('_',' ')} · {inspection.status}</p></section>
      {!!tests.length&&<p className="rounded-lg bg-indigo-50 p-3 text-sm text-indigo-900">{results.length} of {tests.length} tests recorded</p>}
      {!tests.length&&<p className="rounded-xl border bg-white p-4 text-sm">No published tests are configured for this product and stage.</p>}
      {tests.map(test=>{const previous=results.find(item=>item.template_id===test.id);return <form key={`${test.id}:${previous?.result||''}`} onSubmit={e=>save(e,test)} className="grid gap-4 rounded-2xl border bg-white p-4 shadow-sm sm:grid-cols-2 sm:p-6">
        <div className="sm:col-span-2"><h3 className="font-bold">{test.title} {test.required&&<span className="text-xs text-amber-700">Required</span>}</h3>
          <p className="text-xs text-slate-500">{test.test_code}</p></div>
        <p className="text-sm sm:col-span-2"><strong>Method:</strong> {test.method}</p>
        <p className="text-sm sm:col-span-2"><strong>Acceptance:</strong> {test.acceptance_criteria}
          {(test.min_value!==null||test.max_value!==null)&&` · ${test.min_value??'—'} to ${test.max_value??'—'} ${test.unit||''}`}</p>
        <label className="text-sm font-medium">Result<select name="result" required defaultValue={previous?.result||''} className={field}>
          <option value="" disabled>Choose result</option>
          <option value="pass">Pass</option><option value="fail">Fail</option>{!test.required&&<option value="na">Not applicable</option>}</select></label>
        <label className="text-sm font-medium">Measured value {test.unit||''}<input name="measuredValue" type="number" step="any" defaultValue={previous?.measured_value??''} className={field} /></label>
        <label className="text-sm font-medium sm:col-span-2">Observation<textarea name="observation" rows={3} defaultValue={previous?.observation??''} className={field} /></label>
        <button disabled={busy||!(hasPermission(role,'qc:update_all')||hasPermission(role,'qc:update_assigned'))||!['draft','assigned','in_progress'].includes(inspection.status)} className="min-h-11 rounded-xl bg-slate-900 px-4 font-semibold text-white disabled:opacity-40 sm:col-span-2">
          {previous?'Update result':'Save result'}</button>
      </form>;})}</>}
  </main></WorkspaceFrame>;
}
