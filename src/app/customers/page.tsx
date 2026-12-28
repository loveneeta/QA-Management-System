"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { Dialog } from "@/components/Dialog";
import { ExcelImport } from "@/components/ExcelImport";
import { hasPermission } from "@/lib/auth/roles";

type Customer = { id: string; code: string; name: string; contact_email: string | null; phone: string | null; address: string | null; status: string; order_count: number };
export default function CustomersPage() {
  const [rows, setRows] = useState<Customer[] | null>(null);
  const [role, setRole] = useState("");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Customer | "new" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { const [r, me] = await Promise.all([fetch("/api/customers", { cache: "no-store" }), fetch("/api/auth/me")]); const d = await r.json(); if (!r.ok) throw new Error(d.error || "Customers could not be loaded."); setRows(d.customers); setRole((await me.json()).user?.roleId || ""); }, []);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  const canEdit = hasPermission(role, "customers:manage"), q = search.trim().toLowerCase(), current = editing && editing !== "new" ? editing : null;
  const shown = (rows || []).filter((c) => [c.name, c.code, c.contact_email, c.phone, c.address].some((v) => (v || "").toLowerCase().includes(q)));
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const fd = new FormData(e.currentTarget), v = (k: string) => String(fd.get(k) || "").trim();
    setBusy(true); setError("");
    try {
      const body = current ? { name: v("name"), contactEmail: v("contactEmail"), phone: v("phone"), address: v("address"), status: fd.get("active") ? "active" : "inactive" } : { code: v("code"), name: v("name"), contactEmail: v("contactEmail") || undefined, phone: v("phone") || undefined, address: v("address") || undefined };
      const r = await fetch(current ? `/api/customers/${current.id}` : "/api/customers", { method: current ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), d = await r.json();
      if (!r.ok) throw new Error(d.error || "The customer was not saved."); await load(); setEditing(null); setNotice(`${v("name")} saved.`);
    } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  }
  return <main className="space-y-5"><header className="page-head"><div><h1>Customers</h1><p>Who you make products for, and where they are shipped.</p></div>{canEdit && <div className="actions"><ExcelImport kind="customers" onSaved={() => void load().catch((e) => setError(e.message))}/><button type="button" className="btn is-primary" onClick={() => { setEditing("new"); setError(""); }}><Plus size={17}/>Add customer</button></div>}</header>
    {notice && <p role="status" className="alert is-ok">{notice}</p>}{error && !editing && <p role="alert" className="alert is-error">{error}</p>}
    <input type="search" className="search" aria-label="Search customers" placeholder="Search name, code or address" value={search} onChange={(e) => setSearch(e.target.value)}/>
    {!rows ? !error && <p role="status">Loading customers…</p> : !shown.length ? <p className="alert">{q ? "Nothing matches your search." : "No customers yet."}</p> :
      <ul className="record-list">{shown.map((c) => <li key={c.id} className="record-row"><span className="flex-1"><strong>{c.name}</strong><small>{[c.code, c.contact_email, c.phone].filter(Boolean).join(" · ")}</small>{c.address && <small>{c.address}</small>}</span>
        <span className="record-end">{c.status !== "active" && <span className="pill is-warn">Not in use</span>}<Link className="link" href={`/orders?q=${encodeURIComponent(c.name)}`}>{c.order_count} {c.order_count === 1 ? "order" : "orders"}</Link>{canEdit && <button type="button" className="btn" onClick={() => { setEditing(c); setError(""); }}>Edit</button>}</span></li>)}</ul>}
    {editing && <Dialog title={current ? `Edit ${current.code}` : "Add customer"} onClose={() => setEditing(null)}><form className="space-y-4" onSubmit={(e) => void save(e)}>
      {!current && <label className="field">Short code<input name="code" required minLength={2} maxLength={50} placeholder="OAKEXP"/></label>}<label className="field">Name<input name="name" required minLength={2} maxLength={255} defaultValue={current?.name}/></label>
      <label className="field">Email<input type="email" name="contactEmail" defaultValue={current?.contact_email || ""}/></label><label className="field">Phone<input name="phone" maxLength={50} defaultValue={current?.phone || ""}/></label><label className="field">Delivery address<textarea name="address" rows={3} maxLength={1000} defaultValue={current?.address || ""}/></label>
      {current && <label className="check-row"><input type="checkbox" name="active" defaultChecked={current.status === "active"}/>In use</label>}{error && <p role="alert" className="alert is-error">{error}</p>}
      <div className="actions"><button className="btn is-primary" disabled={busy}>{busy ? "Saving…" : "Save customer"}</button><button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button></div></form></Dialog>}
  </main>;
}
