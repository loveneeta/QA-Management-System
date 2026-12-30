"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { RecordForm, sendJson } from "@/components/RecordForm";
import { useSettled } from "@/lib/use-settled";

type Company = { id: string; code: string; name: string; status: string; storage_mb: number; people: number; used_bytes: number };
const mb = (n: number) => `${Math.round(n).toLocaleString("en-IN")} MB`;
/** For the platform administrator only. */
export default function CompaniesPage() {
  const [data, setData] = useState<{ companies: Company[]; hasMore: boolean } | null>(null), [error, setError] = useState(""), [search, setSearch] = useState(""), q = useSettled(search);
  const [open, setOpen] = useState<{ company?: Company } | null>(null), c = open?.company;
  const load = useCallback(async () => { try { const r = await fetch(`/api/companies?${new URLSearchParams({ q })}`, { cache: "no-store" }), d = await r.json(); if (!r.ok) throw new Error(d.error); setData(d); setError(""); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } }, [q]);
  useEffect(() => { void load(); }, [load]);
  return <main className="space-y-5"><header className="page-head"><div><h1>Companies</h1><p>Each company sees only its own records.</p></div><div className="actions"><button type="button" className="btn is-primary" onClick={() => setOpen({})}><Plus size={17}/>Add company</button></div></header>
    <input type="search" className="search" aria-label="Search companies" placeholder="Search name or code" value={search} onChange={(e) => setSearch(e.target.value)}/>
    {error && <p role="alert" className="alert is-error">{error}</p>}{data?.hasMore && <p className="hint">Only the first 200 are shown. Search to find others.</p>}
    {!data ? !error && <p role="status">Loading…</p> : !data.companies.length ? <p className="alert">No company matches.</p> : <ul className="record-list">{data.companies.map((x) => <li key={x.id} className="record-row"><span className="flex-1"><strong>{x.name}</strong><small>{x.code}, {x.people} {x.people === 1 ? "person" : "people"}</small><small>Photos: {mb(x.used_bytes / 1048576)} of {mb(x.storage_mb)}</small></span>
      <span className="record-end"><span className={`pill is-${x.status === "active" ? "ok" : "bad"}`}>{x.status === "active" ? "Active" : "Off"}</span><button type="button" className="btn" onClick={() => setOpen({ company: x })}>Edit</button></span></li>)}</ul>}
    {open && <RecordForm title={c ? `Edit ${c.name}` : "Add company"} onClose={() => setOpen(null)} note={!c && <p className="hint">The first admin is asked to choose their own password after signing in. They add everybody else.</p>}
      fields={[{ name: "name", label: "Company name", required: true, minLength: 2, maxLength: 255, value: c?.name }, ...(c ? [] : [{ name: "code", label: "Short code", required: true, minLength: 2, maxLength: 30, placeholder: "NOBLE" }]), { name: "storageMb", label: "Photo storage (MB)", type: "number", required: true, min: 100, max: 10000000, value: c?.storage_mb || 5120 },
        ...(c ? [{ name: "active", label: "Active. Turning this off signs everybody out; nothing is deleted.", type: "checkbox" as const, value: c.status === "active" }] : [{ name: "adminName", label: "First admin's name", required: true, minLength: 2, maxLength: 100 }, { name: "adminEmail", label: "First admin's email", type: "email" as const, required: true }, { name: "adminPassword", label: "First password, at least 10 characters", required: true, minLength: 10, maxLength: 200 }])]}
      save={async (v) => { await sendJson(c ? `/api/companies/${c.id}` : "/api/companies", c ? "PATCH" : "POST", v); await load(); }}/>}
  </main>;
}
