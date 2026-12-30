"use client";

import Link from "next/link";
import { ImageOff } from "lucide-react";
import { Board } from "@/components/Board";
import { complaintLabel } from "@/lib/complaints/status";
import { COMPLAINT_COLUMNS } from "@/lib/quality/case-stages";

export type ComplaintCard = { id: string; product_id: string | null; title: string; status: string; due_date: string | null; created_at: string; sku: string | null; product_name: string | null; order_number: string | null;
  owner_name: string | null; overdue: boolean; status_total: number; mine_to_fix: boolean; reported_by_me: boolean; photo_id: string | null };
const day = (d: string) => new Date(d.length === 10 ? `${d}T00:00:00` : d).toLocaleDateString(undefined, { day: "numeric", month: "short" });

export function ComplaintThumb({ id }: { id: string | null }) {
  return id
    // eslint-disable-next-line @next/next/no-img-element
    ? <img className="complaint-thumb" src={`/api/complaints/evidence/${id}/view?variant=thumb`} alt="" loading="lazy"/>
    : <span className="complaint-thumb"><ImageOff size={20} aria-hidden="true"/></span>;
}
const facts = (c: ComplaintCard) => <>
  <p>{[c.order_number, c.sku].filter(Boolean).join(" · ") || "No order linked"}</p>
  {c.owner_name && c.status !== "closed" && <p>{c.mine_to_fix ? "You are fixing this" : c.owner_name}</p>}
  {c.due_date && c.status !== "closed" && <p className={c.overdue ? "is-late" : undefined}>{c.overdue ? "Overdue since" : "Due"} {day(c.due_date)}</p>}</>;

export function ComplaintBoard({ cards }: { cards: ComplaintCard[] }) {
  return <div className="board-even"><Board label="Complaints by step" columns={COMPLAINT_COLUMNS.map((column) => {
    const mine = cards.filter((c) => column.statuses.includes(c.status)), totals = new Map(mine.map((c) => [c.status, c.status_total]));
    return { id: column.id, label: column.label, empty: "None.", tone: column.id === "closed" ? "done" as const : undefined, total: [...totals.values()].reduce((sum, n) => sum + n, 0),
      cards: mine.map((c) => ({ key: c.id, body: <><Link href={`/complaints/${c.id}`} className="card-head"><ComplaintThumb id={c.photo_id}/>{c.title}</Link>{facts(c)}
        {["reopened", "in_progress"].includes(c.status) && <small className="pill is-info">{c.status === "in_progress" ? "Started" : "Reopened"}</small>}</> })) };
  })}/></div>;
}

export function ComplaintList({ cards, empty }: { cards: ComplaintCard[]; empty: string }) {
  if (!cards.length) return <p className="alert">{empty}</p>;
  return <ul className="record-list">{cards.map((c) => <li key={c.id}><Link href={`/complaints/${c.id}`}><ComplaintThumb id={c.photo_id}/><span className="flex-1"><strong>{c.title}</strong><small>{[c.order_number, c.sku, `reported ${day(c.created_at)}`].filter(Boolean).join(" · ")}</small></span>
    <span className="record-end">{c.overdue && <span className="pill is-bad">Overdue</span>}<span className={`pill is-${c.status === "closed" ? "ok" : ["awaiting_qc", "resolved"].includes(c.status) ? "warn" : "info"}`}>{complaintLabel(c.status)}</span></span></Link></li>)}</ul>;
}
