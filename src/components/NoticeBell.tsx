"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Bell } from "lucide-react";
import { Dialog } from "@/components/Dialog";

type Notice = { id: string; message: string; created_at: string; read_at: string | null; href: string | null };
/** Everything someone needs to know about their work, from any page. */
export function NoticeBell() {
  const path = usePathname();
  const [notices, setNotices] = useState<Notice[]>([]);
  const [open, setOpen] = useState(false);
  const load = useCallback(async () => { const r = await fetch("/api/complaints/notifications", { cache: "no-store" }); if (r.ok) setNotices((await r.json()).notifications || []); }, []);
  // Refreshes on every page change, once a minute while the tab is visible, and when it is opened.
  useEffect(() => { load().catch(() => {}); }, [load, path]);
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === "visible") load().catch(() => {}); }, 60_000); return () => clearInterval(t); }, [load]);
  const mark = async (body: object) => { await fetch("/api/complaints/notifications", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => {}); await load().catch(() => {}); };
  const unread = notices.filter((n) => !n.read_at).length;
  return <><button type="button" className="notice-bell" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} onClick={() => { setOpen(true); load().catch(() => {}); }}><Bell size={18}/>{unread > 0 && <span className="count" aria-hidden="true">{unread > 49 ? "50+" : unread}</span>}</button>
    {open && <Dialog title="Notifications" onClose={() => setOpen(false)}>{unread > 1 && <button type="button" className="btn mb-3" onClick={() => void mark({ all: true })}>Mark all as read</button>}
      {!notices.length ? <p className="hint">Nothing yet. You will hear here when work is waiting for you.</p> : <ul className="update-list">{notices.map((n) => <li key={n.id} className={n.read_at ? undefined : "is-new"}>{n.href ? <a href={n.href} onClick={(e) => { e.preventDefault(); void (async () => { if (!n.read_at) await mark({ id: n.id }); window.location.assign(n.href!); })(); }}>{n.message}</a> : <span>{n.message}</span>}<small>{new Date(n.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</small></li>)}</ul>}</Dialog>}</>;
}
