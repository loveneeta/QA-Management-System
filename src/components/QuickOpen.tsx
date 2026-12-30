"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ArrowLeft, ChevronRight, Plus, Search } from "lucide-react";
import type { QuickCard } from "@/app/api/quick/[type]/[id]/route";
import type { QuickResult } from "@/app/api/quick/search/route";
import { Dialog } from "@/components/Dialog";
import { ProductPhoto } from "@/components/ProductPhoto";
import { hasPermission } from "@/lib/auth/roles";
import { canOpenWorkspace } from "@/lib/auth/workspace-access";
import { openNew, openRecord, useRecordRequests, type RecordType } from "@/lib/use-open-new";

type Page = { label: string; href: string; group: string };
const KINDS: Record<QuickResult["type"], string> = { product: "Product", order: "Order", inspection: "Inspection", complaint: "Complaint", capa: "CAPA" };
const words = (s: string) => s.replaceAll("_", " ");
const tone = (s: string) => (/approved|active|cleared|completed|closed|passed/.test(s) ? "is-ok" : /reject|rework|critical/.test(s) ? "is-bad" : /submitted|waiting|hold|pending|major/i.test(s) ? "is-warn" : "is-info");

/** Things that can be created from any page. `modal` opens the form straight away. */
const NEW: { label: string; hint: string; path: string; modal?: string; allowed: (role: string) => boolean }[] = [
  { label: "Order", hint: "Products, dates and who does what", path: "/orders", modal: "new_order", allowed: (r) => hasPermission(r, "orders:manage") },
  { label: "Product", hint: "Size, material and tolerance", path: "/products", modal: "new_product", allowed: (r) => hasPermission(r, "products:manage") },
  { label: "Inline QC", hint: "First pieces of a line", path: "/qc/inline", allowed: (r) => hasPermission(r, "qc:create") || hasPermission(r, "qc:create_assigned") },
  { label: "Midline QC", hint: "Sample while producing", path: "/workspace/midline_qc", allowed: (r) => hasPermission(r, "qc:create") || hasPermission(r, "qc:create_assigned") },
  { label: "Final QC", hint: "Finished pieces before dispatch", path: "/workspace/final_qc", modal: "new_final", allowed: (r) => hasPermission(r, "qc:create") || hasPermission(r, "qc:create_assigned") },
  { label: "Complaint", hint: "Report a problem with photos", path: "/complaints", modal: "new_complaint", allowed: (r) => ["QA_MANAGER", "COMPANY_ADMIN", "EMPLOYEE_REPORTER", "PRODUCTION_STAFF", "QA_INSPECTOR", "PRODUCTION_SUPERVISOR"].includes(r) },
  { label: "CAPA", hint: "Fix a cause for good", path: "/quality", modal: "new_capa", allowed: (r) => ["QA_MANAGER", "COMPANY_ADMIN"].includes(r) },
];

function NewMenu({ role }: { role: string }) {
  const router = useRouter(), pathname = usePathname(), ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const outside = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const items = NEW.filter((n) => n.allowed(role));
  if (!items.length) return null;
  function choose(item: (typeof NEW)[number]) {
    setOpen(false);
    if (item.modal && pathname === item.path) openNew(item.modal); else router.push(item.modal ? `${item.path}?modal=${item.modal}` : item.path);
  }
  function keys(e: ReactKeyboardEvent) {
    const all = [...ref.current!.querySelectorAll<HTMLElement>("[role=menuitem]")], at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") { setOpen(false); ref.current?.querySelector("button")?.focus(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); all[(at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus(); }
    else if (e.key === "Tab") setOpen(false);
  }
  return <div className="new-menu" ref={ref} onKeyDown={open ? keys : undefined}>
    <button type="button" className="btn is-primary" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><Plus size={17}/><span>New</span></button>
    {open && <div role="menu" aria-label="Create new" className="menu-panel">{items.map((item) => <button key={item.label} type="button" role="menuitem" tabIndex={-1} onClick={() => choose(item)}><strong>{item.label}</strong><small>{item.hint}</small></button>)}</div>}
  </div>;
}

function Finder({ pages, onClose }: { pages: Page[]; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<QuickResult[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (query.trim().length < 2) { setFound([]); setState("idle"); return; }
    const controller = new AbortController(); setState("loading");
    const timer = setTimeout(async () => {
      try { const r = await fetch(`/api/quick/search?${new URLSearchParams({ q: query })}`, { signal: controller.signal }); const d = await r.json(); if (!r.ok) throw new Error(); setFound(d.results); setState("idle"); setActive(0); }
      catch { if (!controller.signal.aborted) setState("error"); }
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query]);
  const near = pages.filter((p) => p.label.toLowerCase().includes(query.trim().toLowerCase())).slice(0, query.trim() ? 5 : 8);
  const rows = [...found.map((r) => ({ key: `${r.type}${r.id}`, title: r.title, detail: [KINDS[r.type], r.detail].filter(Boolean).join(", "), status: r.status, productId: r.productId, picture: true,
    go: () => { if (r.type === "complaint" || r.type === "capa") router.push(`/${r.type === "capa" ? "quality" : "complaints"}/${r.id}`); else openRecord(r.type, r.id); } })),
    ...near.map((p) => ({ key: p.href, title: p.label, detail: p.group, status: null, productId: null, picture: false, go: () => router.push(p.href) }))];
  const choose = (n: number) => { const row = rows[n]; if (row) { onClose(); row.go(); } };
  useEffect(() => { list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [active]);
  return <Dialog title="Open anything" onClose={onClose}>
    <input type="search" className="search is-wide" autoFocus role="combobox" aria-expanded="true" aria-controls="finder-list" aria-activedescendant={rows[active] ? `finder-${active}` : undefined} aria-label="Search orders, products, inspections, complaints and pages"
      placeholder="Order, product, inspection number or page" value={query} onChange={(e) => { setQuery(e.target.value); setActive(0); }}
      onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, Math.min(rows.length - 1, a + (e.key === "ArrowDown" ? 1 : -1)))); } else if (e.key === "Enter") { e.preventDefault(); choose(active); } }}/>
    <ul id="finder-list" ref={list} role="listbox" aria-label="Results" className="finder-list">{rows.map((row, n) => <li key={row.key} id={`finder-${n}`} role="option" aria-selected={n === active} onPointerMove={() => setActive(n)} onClick={() => choose(n)}>
      {row.picture ? <ProductPhoto productId={row.productId} name="" decorative size="sm"/> : <span className="product-photo is-sm"><ChevronRight size={18} aria-hidden="true"/></span>}
      <span><strong>{row.title}</strong><small>{row.detail}</small></span>{row.status && <span className={`pill ${tone(row.status)}`}>{words(row.status)}</span>}</li>)}</ul>
    <p className="hint" role="status">{state === "loading" ? "Searching…" : state === "error" ? "Search is not available right now." : query.trim().length >= 2 && !rows.length ? "Nothing matches." : ""}</p>
  </Dialog>;
}

/** The same pop-up for every record: picture, key facts, what belongs to it, and where to go next. */
function RecordCard({ request, onOpen, onBack, onClose }: { request: { type: RecordType; id: string }; onOpen: (r: { type: RecordType; id: string }) => void; onBack?: () => void; onClose: () => void }) {
  const [card, setCard] = useState<QuickCard | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController(); setCard(null); setError("");
    fetch(`/api/quick/${request.type}/${request.id}`, { signal: controller.signal, cache: "no-store" }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); setCard(d.card); }).catch((e) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "This record could not be opened."); });
    return () => controller.abort();
  }, [request.type, request.id]);
  return <Dialog title={card?.kind || "Opening…"} onClose={onClose} wide>
    {onBack && <button type="button" className="back-link" onClick={onBack}><ArrowLeft size={15}/>Back</button>}
    {error ? <p role="alert" className="alert is-error">{error}</p> : !card ? <p role="status">Opening…</p> : <div className="record-card">
      <ProductPhoto productId={card.productId} name={card.title} size="lg"/>
      <div className="min-w-0 space-y-4"><div><h3>{card.title}</h3><p className="hint">{card.subtitle}</p>{card.status && <span className={`pill ${tone(card.status)}`}>{card.status}</span>}</div>
        <dl className="facts">{card.facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></div>
      <section className="record-card-list"><h4>{card.list.title}</h4>{!card.list.rows.length ? <p className="hint">{card.list.empty}</p> : <ul>{card.list.rows.map((r) => { const body = <>{(r.productId && card.type === "order") && <ProductPhoto productId={r.productId} name="" decorative size="sm"/>}<span><strong>{r.title}</strong><small>{r.detail}</small></span>{r.status && <span className={`pill ${tone(r.status)}`}>{words(r.status)}</span>}</>;
        return <li key={r.id + r.title}>{r.type ? <button type="button" onClick={() => onOpen({ type: r.type!, id: r.id })}>{body}</button> : <div>{body}</div>}</li>; })}</ul>}</section>
      <div className="actions record-card-actions">{card.actions.map((a) => a.newTab ? <a key={a.href} className="btn" href={a.href} target="_blank" rel="noreferrer">{a.label}</a> : a.href.includes("?") ? <a key={a.href} className={a.primary ? "btn is-primary" : "btn"} href={a.href}>{a.label}</a> : <Link key={a.href} className={a.primary ? "btn is-primary" : "btn"} href={a.href} onClick={onClose}>{a.label}</Link>)}</div>
    </div>}
  </Dialog>;
}

export function QuickOpen({ role, pages }: { role: string; pages: Page[] }) {
  const [finding, setFinding] = useState(false);
  const [trail, setTrail] = useState<{ type: RecordType; id: string }[]>([]);
  useRecordRequests((r) => setTrail([r]));
  useEffect(() => {
    const keys = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setFinding(true); } };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);
  return <>
    <button type="button" className="finder-button" onClick={() => setFinding(true)} aria-label="Open anything" aria-keyshortcuts="Meta+K Control+K"><Search size={16}/><span>Search orders, products, inspections</span><kbd>⌘K</kbd></button>
    <NewMenu role={role}/>
    {finding && <Finder pages={pages.filter((p) => canOpenWorkspace(p.href, role))} onClose={() => setFinding(false)}/>}
    {trail.length > 0 && <RecordCard request={trail[trail.length - 1]} onClose={() => setTrail([])} onOpen={(r) => setTrail((t) => [...t, r])} onBack={trail.length > 1 ? () => setTrail((t) => t.slice(0, -1)) : undefined}/>}
  </>;
}
