"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { AlertTriangle, CalendarDays, CheckCircle2, ChevronRight, Inbox, PenLine, PlayCircle } from "lucide-react";
import { ProductPhoto } from "@/components/ProductPhoto";
import { homeTasks, type AssignedWork, type HomeSection } from "@/lib/operations/home-tasks";

const SECTIONS: { id: HomeSection; label: string; icon: typeof Inbox }[] = [
  { id: "overdue", label: "Overdue", icon: AlertTriangle },
  { id: "today", label: "Due today", icon: CalendarDays },
  { id: "approvals", label: "To review", icon: PenLine },
  { id: "progress", label: "In progress", icon: PlayCircle },
  { id: "next", label: "Up next", icon: Inbox },
];
const PREVIEW = 5;

const dueLabel = (day: string) =>
  new Date(`${day}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export function TaskHome({ work, error, canApprove, onRetry }: {
  work: AssignedWork | null; error?: boolean; canApprove: boolean; onRetry: () => void;
}) {
  const [expanded, setExpanded] = useState<HomeSection | null>(null);
  const tasks = useMemo(() => (work ? homeTasks(work) : []), [work]);
  if (error) return <div role="alert" className="task-empty">Your assigned work could not be loaded.
    <button type="button" onClick={onRetry}>Try again</button></div>;
  if (!work) return null;

  const sections = SECTIONS.filter((s) => s.id !== "approvals" || canApprove || tasks.some((t) => t.section === "approvals"));
  const inSection = (id: HomeSection) => tasks.filter((t) => t.section === id);
  // The tiles already show the zeros, so only sections with work take up space.
  const filled = sections.filter((s) => inSection(s.id).length);
  return <div className="space-y-4">
    <nav className="task-tiles" aria-label="Your work at a glance">
      {sections.map(({ id, label, icon: Icon }) => {
        const count = inSection(id).length;
        const body = <><Icon size={18} aria-hidden="true"/><span>{label}</span><strong>{count}</strong></>;
        return count
          ? <a key={id} href={`#home-${id}`} className={id === "overdue" ? "task-tile is-late" : "task-tile"}>{body}</a>
          : <div key={id} className="task-tile">{body}</div>;
      })}
    </nav>
    {!tasks.length
      ? <div className="task-empty"><CheckCircle2 size={20} aria-hidden="true"/> You have no open work. New assignments will appear here.</div>
      : <div className={filled.length > 1 ? "task-columns" : undefined}>
        {filled.map(({ id, label }) => {
          const rows = inSection(id);
          const open = expanded === id;
          return <section key={id} id={`home-${id}`} className="task-section" aria-labelledby={`home-${id}-title`}>
            <header><h2 id={`home-${id}-title`}>{label} <span>{rows.length}</span></h2>
              {rows.length > PREVIEW && <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? null : id)}>
                {open ? "Show fewer" : `View all ${rows.length}`}</button>}
            </header>
            <ul>{(open ? rows : rows.slice(0, PREVIEW)).map((task) => <li key={task.key}>
              <Link href={task.href} className={id === "overdue" ? "task-card is-late" : "task-card"}>
                <ProductPhoto productId={task.productId} name="" decorative size="sm"/><span className="task-card-body"><small>{task.kind}</small><strong>{task.title}</strong><span>{task.detail}</span></span>
                {task.due && <time dateTime={task.due}>{dueLabel(task.due)}</time>}
                <ChevronRight size={16} aria-hidden="true"/>
              </Link>
            </li>)}</ul>
          </section>;
        })}
      </div>}
  </div>;
}
