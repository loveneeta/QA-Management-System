'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { COMPLAINT_TRANSITIONS } from '@/lib/complaints/status';
import { STANDARD_DEFECTS } from '@/lib/quality/defect-catalog';
import { OrderProductPicker } from '@/components/OrderProductPicker';
import { PhotoEvidencePicker } from '@/components/PhotoEvidencePicker';
import { SearchSelect, FormSearchSelect } from '@/components/SearchSelect';
import { ComplaintEvidenceGallery } from '@/components/ComplaintEvidenceGallery';
import { WorkspaceFrame } from '@/components/WorkspaceFrame';

type Complaint = {
  id: string; title: string; description: string; status: string; defect_code: string;
  sku: string; order_number: string; created_at: string; updated_at: string;
  owner_id: string | null; reporter_id: string; department: string | null;
  corrective_action: string | null; effectiveness: string | null;
};
type Choice = { id: string; full_name?: string; name?: string };
type Evidence = { id: string; case_id: string; server_received_at: string };
type Notification = { id:string;case_id:string|null;message:string;created_at:string;read_at:string|null };
type Data = {
  cases: Complaint[]; hasMore: boolean; evidence: Evidence[];
  taxonomy: { code: string; label: string }[]; owners: Choice[]; departments: Choice[];
  manager: boolean; canReport: boolean; userId: string;
};

const inputClass = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none';

async function fileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

export default function ComplaintsPage() {
  const [data, setData] = useState<Data | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [prefill, setPrefill] = useState<{ order: string; sku: string } | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [notifications,setNotifications] = useState<Notification[]>([]);
  const [reportOpen, setReportOpen] = useState(false);
  const [selectedDefect, setSelectedDefect] = useState("");
  const [photos,setPhotos] = useState<File[]>([]);

  const load = useCallback(async (signal: AbortSignal) => {
    const params = new URLSearchParams({ page: String(page), search });
    const response = await fetch(`/api/complaints?${params}`, { signal });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Could not load complaints.');
    setData(payload);
  }, [page, search]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      load(controller.signal).catch(e => { if (!controller.signal.aborted) setError(String(e)); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load, revision]);

  useEffect(() => {
    fetch('/api/complaints/notifications').then(async response => {
      const payload=await response.json();if(!response.ok)throw new Error(payload.error);
      setNotifications(payload.notifications);
    }).catch(() => {});
  }, [revision]);

  async function markRead(id:string){
    const response=await fetch('/api/complaints/notifications',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({id})});
    if(response.ok)setNotifications(current=>current.map(item=>item.id===id?{...item,read_at:new Date().toISOString()}:item));
  }

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('ticket');
    if (!token) return;
    fetch(`/api/complaints/qr?token=${encodeURIComponent(token)}`)
      .then(async response => { const payload = await response.json(); if (!response.ok) throw new Error(payload.error); return payload; })
      .then(payload => { setPrefill({ order: payload.order, sku: payload.sku }); setReportOpen(true); })
      .catch(e => setError(String(e)));
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const values = new FormData(form);
    const files = photos;
    setError(''); setSuccess('');
    if (files.length < 1 || files.length > 5) { setError('Choose 1–5 photographs.'); return; }
    if (files.some(file => file.size > 3 * 1024 * 1024) || files.reduce((sum, file) => sum + file.size, 0) > 12 * 1024 * 1024) {
      setError('Each photo must be at most 3 MB; the combined size must be at most 12 MB.'); return;
    }
    setBusy(true);
    try {
      const photos = await Promise.all(files.map(fileAsDataUrl));
      const response = await fetch('/api/complaints', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: values.get('title'), description: values.get('description'),
          order: values.get('order'), sku: values.get('sku'), defectCode: values.get('defectCode'), photos }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Complaint could not be submitted.');
      setSuccess(`Complaint ${payload.complaint.id} submitted with ${payload.complaint.photoCount} photo(s).`);
      form.reset(); setPhotos([]); setSelectedDefect(""); setPrefill(null); setReportOpen(false); setPage(1); setRevision(value => value + 1);
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  }

  async function update(e: FormEvent<HTMLFormElement>, id: string) {
    e.preventDefault();
    if (busy) return;
    const values = new FormData(e.currentTarget);
    const body = Object.fromEntries([...values].filter(([, value]) => value !== ''));
    setBusy(true); setError(''); setSuccess('');
    try {
      const response = await fetch('/api/complaints', { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, id }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Status could not be changed.');
      setSuccess(`Complaint ${id} moved to ${payload.complaint.status.replaceAll('_', ' ')}.`);
      setRevision(value => value + 1);
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  }

  async function makeQr(order: string, sku: string) {
    setError('');
    const response = await fetch(`/api/complaints/qr?${new URLSearchParams({ order, sku })}`);
    const payload = await response.json();
    if (!response.ok) { setError(payload.error || 'QR could not be created.'); return; }
    setQr(payload.image);
  }

  return <WorkspaceFrame><main className="mx-auto max-w-6xl space-y-6 p-4 pb-16 sm:p-8">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><Link href="/" className="text-sm text-blue-700 underline">← Dashboard</Link>
        <h1 className="mt-2 text-3xl font-bold text-slate-900">Quality complaints</h1>
        <p className="text-sm text-slate-600">Submit a factory issue and follow its full review history.</p></div>
      <Link href="/quality" className="rounded-lg border px-4 py-2 text-sm">CAPA and analytics</Link>
    </div>
    {error && <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-800">{error}</div>}
    {success && <div role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-emerald-800">{success}</div>}
    <section className="rounded-xl border bg-white p-4 shadow-sm sm:p-6">
      <h2 className="font-semibold">Updates {notifications.filter(item=>!item.read_at).length>0&&<span className="rounded-full bg-blue-100 px-2 text-xs text-blue-900">{notifications.filter(item=>!item.read_at).length} new</span>}</h2>
      {notifications.length===0?<p className="mt-2 text-sm text-slate-500">No updates yet.</p>:<div className="mt-3 max-h-48 space-y-2 overflow-y-auto">
        {notifications.map(item=><div key={item.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm ${item.read_at?'bg-white':'bg-blue-50'}`}>
          <div><p>{item.message}</p><p className="text-xs text-slate-500">{new Date(item.created_at).toLocaleString()}</p></div>
          {!item.read_at&&<button onClick={()=>void markRead(item.id)} className="min-h-10 rounded-lg border bg-white px-3 text-xs">Mark read</button>}
        </div>)}
      </div>}
    </section>
    {data?.canReport && <section id="report-problem" className="rounded-xl border bg-white p-4 shadow-sm sm:p-6">
      <button type="button" aria-expanded={reportOpen} aria-controls="report-form"
        onClick={() => setReportOpen(!reportOpen)}
        className="flex w-full items-center justify-between gap-3 text-left">
        <span><span className="block text-lg font-semibold">Report a problem</span>
          <span className="block text-sm text-slate-600">Submit an issue with supporting photos.</span></span>
        <span className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white">{reportOpen ? 'Close' : 'New report'}</span>
      </button>
      {reportOpen && <div id="report-form">
      {data && !data.taxonomy.length && <p className="mt-2 text-sm text-amber-800">A QC manager must configure defect types before complaints can be submitted.</p>}
      <form onSubmit={submit} className="mt-4 grid gap-4 md:grid-cols-2">
        <label className="text-sm font-medium">Title<input name="title" required minLength={3} maxLength={200} className={inputClass} /></label>
        <div><SearchSelect label="Defect type" name="defectCode" required value={selectedDefect} onChange={setSelectedDefect}
          options={(data?.taxonomy||[]).map(item=>({value:item.code,label:item.label,
            keywords:STANDARD_DEFECTS.find(d=>d.code===item.code)?.examples}))}/></div>
        <div className="md:col-span-2"><OrderProductPicker required value={prefill} onChange={item=>setPrefill(item)}/></div>
        <label className="text-sm font-medium md:col-span-2">Description<textarea name="description" required minLength={3} maxLength={5000} rows={4} className={inputClass} /></label>
        <div className="md:col-span-2"><PhotoEvidencePicker files={photos} onChange={setPhotos}/></div>
        <button disabled={busy || !data?.taxonomy.length} className="rounded-lg bg-blue-700 px-5 py-3 font-semibold text-white disabled:opacity-50 md:col-span-2">
          {busy ? 'Saving and checking photos…' : 'Submit complaint'}</button>
      </form>
      </div>}
    </section>}
    {data && <details open className="rounded-xl border bg-white p-4 sm:p-6">
      <summary className="cursor-pointer text-lg font-semibold">Available defect types ({data.taxonomy.length})</summary>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {data.taxonomy.map(item=><div key={item.code} className="defect-type-card rounded-lg border p-3">
          <strong className="text-sm">{item.label}</strong>
          <p className="text-xs text-slate-600">{STANDARD_DEFECTS.find(d=>d.code===item.code)?.examples||item.label}</p>
          {data.canReport&&<button type="button" className="defect-type-action" onClick={()=>{
            setSelectedDefect(item.code);setReportOpen(true);
            requestAnimationFrame(()=>document.getElementById("report-problem")?.scrollIntoView({behavior:"smooth",block:"start"}));
          }}>Report this type →</button>}
        </div>)}
      </div>
    </details>}
    <section className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-semibold">Tickets</h2><input aria-label="Search complaints" placeholder="Search tickets or orders" value={search}
        onChange={e => { setSearch(e.target.value); setPage(1); }} className={`${inputClass} max-w-xs`} /></div>
      {!data && !error && <p role="status" className="rounded-lg border bg-white p-4">Loading complaints…</p>}
      {data?.cases.map(ticket => <article key={ticket.id} className="rounded-xl border bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-lg font-semibold">{ticket.title}</h3>
          <p className="text-xs text-slate-500">{ticket.id} · {ticket.order_number} · {ticket.sku} · {new Date(ticket.created_at).toLocaleString()}</p></div>
          <span className="rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold text-blue-900">{ticket.status.replaceAll('_', ' ')}</span></div>
        <p className="mt-3 whitespace-pre-wrap text-sm">{ticket.description}</p>
        <p className="mt-2 text-xs text-slate-500">Defect: {ticket.defect_code} · Department: {ticket.department || 'Unassigned'}</p>
        <ComplaintEvidenceGallery ids={data.evidence.filter(photo=>photo.case_id===ticket.id).map(photo=>photo.id)}/>
        {ticket.corrective_action && <p className="mt-3 text-sm"><strong>Correction:</strong> {ticket.corrective_action}</p>}
        {data.manager && COMPLAINT_TRANSITIONS[ticket.status]?.length > 0 && <details className="mt-4 border-t pt-3">
          <summary className="cursor-pointer font-semibold">Manage complaint</summary>
          <form onSubmit={e => update(e, ticket.id)} className="mt-3 grid gap-3 md:grid-cols-3">
          <label className="text-xs">Move to<select name="status" className={inputClass}>{COMPLAINT_TRANSITIONS[ticket.status].map(status =>
            <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}</select></label>
          <FormSearchSelect label="Owner" name="ownerId" options={data.owners.map(o=>({value:o.id,label:o.full_name||o.id}))}/>
          <FormSearchSelect label="Department" name="departmentId" options={data.departments.map(d=>({value:d.id,label:d.name||d.id}))}/>
          <label className="text-xs">Due date<input name="dueDate" type="date" className={inputClass} /></label>
          <label className="text-xs">Correction<textarea name="correctiveAction" className={inputClass} /></label>
          <label className="text-xs">Verification or reason<textarea name="effectiveness" className={inputClass} /></label>
          <label className="text-xs md:col-span-3">Note<textarea name="note" className={inputClass} /></label>
          <button disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50 md:col-span-3">Save status</button>
        </form></details>}
        {data.manager && <button onClick={() => void makeQr(ticket.order_number, ticket.sku)} className="mt-3 text-xs text-blue-700 underline">Create secure intake QR for this order and SKU</button>}
      </article>)}
      {data && !data.cases.length && <p className="rounded-lg border bg-white p-4 text-sm">No tickets match your search.</p>}
      <div className="flex gap-3"><button disabled={page <= 1} onClick={() => setPage(value => value - 1)} className="rounded-lg border px-4 py-2 disabled:opacity-40">Previous</button>
        <span className="py-2 text-sm">Page {page}</span><button disabled={!data?.hasMore} onClick={() => setPage(value => value + 1)} className="rounded-lg border px-4 py-2 disabled:opacity-40">Next</button></div>
    </section>
    {qr && <div role="dialog" aria-label="Complaint intake QR" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="rounded-xl bg-white p-6 text-center"><h2 className="mb-3 font-semibold">Scan to report this product</h2>
        <img src={qr} alt="Complaint intake QR code" className="mx-auto h-64 w-64" />
        <p className="mt-2 text-xs">The scanner must sign in before submitting a complaint.</p>
        <button onClick={() => setQr(null)} className="mt-4 rounded-lg border px-4 py-2">Close</button></div></div>}
  </main></WorkspaceFrame>;
}
