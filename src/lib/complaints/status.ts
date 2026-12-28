/**
 * A complaint is reported, given to someone to fix, checked, and closed.
 * The database keeps some older in-between statuses; they still work, but people see these four steps.
 */
const INTAKE = ["new", "open", "under_review", "verified", "reopened"];
export const COMPLAINT_TRANSITIONS: Record<string, readonly string[]> = {
  new: ["under_review", "assigned", "closed"],
  open: ["under_review", "assigned", "closed"],
  under_review: ["verified", "new", "assigned", "closed"],
  verified: ["assigned", "closed"],
  assigned: ["assigned", "in_progress", "awaiting_qc"],
  in_progress: ["assigned", "awaiting_qc"],
  awaiting_qc: ["resolved", "in_progress", "closed"],
  resolved: ["closed", "reopened", "in_progress"],
  closed: ["reopened"],
  reopened: ["under_review", "assigned", "closed"],
};
export const canTransitionComplaint = (from: string, to: string): boolean => COMPLAINT_TRANSITIONS[from]?.includes(to) ?? false;
/** Closing from here means "no action needed", because nothing was fixed. */
export const isDismissal = (from: string, to: string) => to === "closed" && INTAKE.includes(from);

const LABELS: Record<string, string> = { new: "New", open: "New", under_review: "In review", verified: "In review", reopened: "Reopened", assigned: "Assigned", in_progress: "Being fixed", awaiting_qc: "Ready to check", resolved: "Ready to check", closed: "Closed" };
export const complaintLabel = (status: string) => LABELS[status] || status.replaceAll("_", " ");
export const complaintReference = (id: string) => `C-${id.slice(0, 8).toUpperCase()}`;

export const COMPLAINT_MANAGERS = ["QA_MANAGER", "COMPANY_ADMIN"];
export type ComplaintAction = "assign" | "reassign" | "dismiss" | "start" | "fixed" | "confirm" | "send_back" | "reopen" | "comment" | "photo" | "edit";
type Person = { roleId: string; userId: string };
type State = { status: string; owner_id: string | null; reporter_id: string | null; fixed_by?: string | null };

/** What this person may do with a complaint now. The screen and the server both use this. */
export function complaintActions(person: Person, c: State): ComplaintAction[] {
  const manager = COMPLAINT_MANAGERS.includes(person.roleId), owner = c.owner_id === person.userId, reporter = c.reporter_id === person.userId;
  const intake = INTAKE.includes(c.status), fixing = ["assigned", "in_progress"].includes(c.status), checking = ["awaiting_qc", "resolved"].includes(c.status);
  const actions: ComplaintAction[] = [];
  if (manager && intake) actions.push("assign", "dismiss");
  if (manager && fixing) actions.push("reassign");
  if ((manager || owner) && c.status === "assigned") actions.push("start");
  if ((manager || owner) && fixing) actions.push("fixed");
  // Whoever did or recorded the fix cannot also be the one who confirms it.
  if (manager && checking && !owner && c.fixed_by !== person.userId) actions.push("confirm");
  if (manager && checking) actions.push("send_back");
  if ((manager || reporter) && c.status === "closed") actions.push("reopen");
  if ((manager || owner) && (fixing || checking)) actions.push("photo");
  if ((manager && c.status !== "closed") || (reporter && ["new", "open", "reopened"].includes(c.status))) actions.push("edit");
  if (person.roleId !== "AUDITOR" && (manager || owner || reporter)) actions.push("comment");
  return actions;
}

/** The action a status change stands for, or null for the older manager-only steps. */
export function actionFor(from: string, to: string): ComplaintAction | null {
  if (to === "assigned") return ["assigned", "in_progress"].includes(from) ? "reassign" : "assign";
  if (isDismissal(from, to)) return "dismiss";
  if (to === "closed") return "confirm";
  if (to === "in_progress") return from === "assigned" ? "start" : "send_back";
  if (to === "awaiting_qc") return "fixed";
  return from === "closed" && to === "reopened" ? "reopen" : null;
}

/** Who has the next move, for people who can only follow. */
export function complaintWaitingFor(c: { status: string; owner_name?: string | null }): string {
  if (INTAKE.includes(c.status)) return "A QA manager will review this and choose who fixes it.";
  if (["assigned", "in_progress"].includes(c.status)) return `${c.owner_name || "The person in charge"} is fixing this.`;
  if (c.status === "closed") return "This complaint is closed.";
  return "The fix is done. A QA manager is checking it.";
}
