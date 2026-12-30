"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ProductPhoto } from "@/components/ProductPhoto";

type Scan = { lot: { product_id: string; product_name: string; sku: string; order_number: string; batch_number: string | null; ordered_quantity: number; cleared: number; sent: number; statusLabel: string; made: number | null }; stopped: string | null; next: { label: string; href: string } | null; inline: string; midline: string; step: string | null };
const GATE: Record<string, string> = { not_required: "Not needed", not_started: "Not done", inspecting: "Being checked", awaiting_decision: "Waiting for a decision", rework: "In repair", repeat: "Must be repeated", passed: "Passed" };
export default function ScanPage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<Scan | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { fetch(`/api/scan/${id}`, { cache: "no-store" }).then(async (r) => { if (r.status === 401) { window.location.assign("/login"); return; } const d = await r.json(); if (!r.ok) throw new Error(d.error); setData(d); }).catch((e) => setError(e.message)); }, [id]);
  if (!data) return <main>{error ? <p role="alert" className="alert is-error">{error}</p> : <p role="status">Finding this lot…</p>}</main>;
  const { lot: l } = data, n = (v: number) => v.toLocaleString("en-IN");
  return <main><div className="scan-card panel"><ProductPhoto productId={l.product_id} name={l.product_name} size="lg"/><p className="eyebrow">{l.order_number}{l.batch_number ? `, ${l.batch_number}` : ""}</p><h1>{l.product_name}</h1><p className="hint">{l.sku}</p>
    {data.stopped ? <p className="alert is-warn">{data.stopped}</p> : data.next ? <Link className="btn is-primary is-big" href={data.next.href}>{data.next.label}</Link> : <p className="alert is-ok">Everything in this lot has been dispatched.</p>}
    <dl className="facts"><div><dt>Pieces</dt><dd>{n(l.ordered_quantity)}</dd></div>{l.made !== null && <div><dt>Made</dt><dd>{n(l.made)}</dd></div>}<div><dt>Cleared</dt><dd>{n(l.cleared)}</dd></div><div><dt>Dispatched</dt><dd>{n(l.sent)}</dd></div><div><dt>Inline QC</dt><dd>{GATE[data.inline]}</dd></div><div><dt>Midline QC</dt><dd>{GATE[data.midline]}</dd></div>{data.step && <div><dt>Next step</dt><dd>{data.step}</dd></div>}<div><dt>Order</dt><dd>{l.statusLabel}</dd></div></dl></div></main>;
}
