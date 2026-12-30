/** Sorts everything assigned to the signed-in user into the Home page sections. */

type Inspection = { id: string; product_id?: string | null; inspection_number: string; stage: string; status: string; sku: string; order_number: string };
export type AssignedWork = {
  inspections?: Inspection[];
  approvals?: Inspection[];
  rework?: { id: string; product_id?: string | null; rework_number: string; rework_status: string; sku: string; order_number: string; target_completion_date?: string | null }[];
  actions?: { id: string; product_id?: string | null; case_id: string; description: string; title: string; due_date: string | null }[];
  stageTasks?: { id: string; product_id?: string | null; stage: string; order_number: string; sku: string; planned_date: string | null; plan_id: string | null; completed: boolean }[];
  complaints?: { id: string; product_id: string | null; title: string; status: string; due_date: string | null; order_number: string | null; sku: string | null; mine: boolean }[];
  plans?: { id: string; product_id?: string | null; order_number: string; sku: string }[];
};

export type HomeSection = "overdue" | "today" | "approvals" | "progress" | "next";
export type HomeTask = {
  key: string; section: HomeSection; kind: string; title: string; detail: string; href: string; due: string | null; productId?: string | null;
};

const words = (value: string) => value.replaceAll("_", " ");
const pad = (value: number) => String(value).padStart(2, "0");

/** Calendar day (YYYY-MM-DD) in the viewer's time zone. Plain dates and midnight-UTC dates keep their own day. */
export function calendarDay(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === "string") {
    const plain = value.match(/^(\d{4}-\d{2}-\d{2})(?:$|T00:00:00(?:\.000)?Z$)/);
    if (plain) return plain[1];
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function homeTasks(work: AssignedWork, now = new Date()): HomeTask[] {
  const today = calendarDay(now)!;
  const place = (due: string | null, started: boolean): HomeSection =>
    due && due < today ? "overdue" : due === today ? "today" : started ? "progress" : "next";

  const tasks: HomeTask[] = [];
  for (const i of work.approvals || []) tasks.push({
    key: `approval-${i.id}`, productId: i.product_id, section: "approvals", kind: "Approval", title: i.inspection_number,
    detail: `${words(i.stage)} inspection · ${i.order_number} · ${i.sku}`, href: `/qc/inspection/${i.id}`, due: null,
  });
  for (const i of work.inspections || []) tasks.push({
    key: `inspection-${i.id}`, productId: i.product_id, section: place(null, i.status === "in_progress"), kind: "Inspection", title: i.inspection_number,
    detail: `${words(i.stage)} · ${i.order_number} · ${i.sku}`, href: `/qc/inspection/${i.id}`, due: null,
  });
  for (const r of work.rework || []) {
    const due = calendarDay(r.target_completion_date);
    tasks.push({
      key: `rework-${r.id}`, productId: r.product_id, section: place(due, r.rework_status === "in_progress"), kind: "Rework", title: r.rework_number,
      detail: `${words(r.rework_status)} · ${r.order_number} · ${r.sku}`, href: `/workspace/rework?reworkId=${r.id}`, due,
    });
  }
  for (const a of work.actions || []) {
    const due = calendarDay(a.due_date);
    tasks.push({
      key: `action-${a.id}`, productId: a.product_id, section: place(due, false), kind: "CAPA action", title: a.description,
      detail: a.title, href: `/quality/${a.case_id}`, due,
    });
  }
  for (const c of work.complaints || []) {
    const fixing = ["assigned", "in_progress"].includes(c.status), due = fixing ? calendarDay(c.due_date) : null;
    tasks.push({
      key: `complaint-${c.id}`, productId: c.product_id, section: fixing ? place(due, c.status === "in_progress") : "approvals", title: c.title,
      kind: fixing ? "Complaint to fix" : ["awaiting_qc", "resolved"].includes(c.status) ? "Fix to check" : "Complaint to review",
      detail: [c.order_number, c.sku].filter(Boolean).join(" · "), href: `/complaints/${c.id}`, due,
    });
  }
  const scheduledPlans = new Set<string>();
  for (const s of work.stageTasks || []) {
    if (s.completed) continue;
    if (s.plan_id) scheduledPlans.add(s.plan_id);
    const due = calendarDay(s.planned_date);
    tasks.push({
      key: `stage-${s.id}`, productId: s.product_id, section: place(due, false), kind: "Production stage", title: `${words(s.stage)} · ${s.order_number}`,
      detail: s.sku, due,
      href: s.stage === "dispatch" ? "/workspace/final_qc"
        : `/manufacturing?${new URLSearchParams({ ...(s.plan_id ? { planId: s.plan_id } : {}), search: s.order_number })}`,
    });
  }
  // A route whose stages are already listed above would only repeat the same work.
  for (const p of work.plans || []) if (!scheduledPlans.has(p.id)) tasks.push({
    key: `plan-${p.id}`, productId: p.product_id, section: "next", kind: "Manufacturing route", title: p.order_number, detail: p.sku,
    href: `/manufacturing?${new URLSearchParams({ planId: p.id, search: p.order_number })}`, due: null,
  });
  return tasks.sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
}
