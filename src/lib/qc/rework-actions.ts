import { REPAIR_PHOTO_STATUSES } from "@/lib/auth/inspection-scope";
import { hasPermission } from "@/lib/auth/roles";

export type ReworkAction = "assign" | "start" | "complete" | "request_reinspection" | "reinspect" | "open_reinspection" | "close" | "photo";
export type ReworkState = { rework_status: string; assigned_to_user_id: string | null; assigned_to_name?: string | null; reinspection_id?: string | null; reinspection_status?: string | null; reinspection_inspector_id?: string | null; original_inspector_id?: string | null };
type Person = { roleId: string; userId: string };
const FAILED = ["rework_required", "rejected"];

/** What this person may do with a rework order now. It mirrors the server's rules, so no button leads to a refusal. */
export function reworkActions(person: Person, order: ReworkState): ReworkAction[] {
  const can = (p: string) => hasPermission(person.roleId, p), status = order.rework_status;
  const manage = can("rework:manage"), mine = manage || (can("rework:update_assigned") && !!person.userId && order.assigned_to_user_id === person.userId);
  const reinspecting = !!order.reinspection_id && !FAILED.includes(order.reinspection_status || "");
  const actions: ReworkAction[] = [];
  // Also while assigned, so a repair can move to someone else.
  if (["open", "assigned"].includes(status) && manage) actions.push("assign");
  if (["open", "assigned", "reinspection_failed"].includes(status) && mine) actions.push("start");
  if (status === "in_progress" && mine) actions.push("complete");
  if (["completed", "awaiting_reinspection"].includes(status) && !reinspecting && (can("qc:create") || can("qc:create_assigned"))) actions.push("reinspect");
  if (status === "completed" && manage && !actions.includes("reinspect")) actions.push("request_reinspection");
  if (status === "awaiting_reinspection" && reinspecting && (can("qc:read_all") || can("reports:view_all") || can("reports:read_all") || (can("qc:read_assigned") && order.reinspection_inspector_id === person.userId))) actions.push("open_reinspection");
  if (status === "reinspection_passed" && manage) actions.push("close");
  if (!["closed", "rejected"].includes(status) && can("evidence:capture") && (["QA_MANAGER", "COMPANY_ADMIN"].includes(person.roleId) || order.original_inspector_id === person.userId)) actions.push("photo");
  // The person doing the repair photographs the finished work.
  else if (REPAIR_PHOTO_STATUSES.includes(status) && !can("evidence:capture") && mine) actions.push("photo");
  return actions;
}

/** Who has the next move, for people who can only watch. */
export function reworkWaitingFor(order: ReworkState): string {
  switch (order.rework_status) {
    case "open": return "A QA manager or admin needs to assign this repair.";
    case "assigned": case "in_progress": case "reinspection_failed": return `Waiting for ${order.assigned_to_name || "the assigned person"} to finish the repair.`;
    case "completed": return "Repaired. An inspector or QA manager needs to reinspect it.";
    case "awaiting_reinspection": return "Waiting for the reinspection result.";
    case "reinspection_passed": return "Passed reinspection. A QA manager or admin can close it.";
    default: return "Nothing more to do.";
  }
}
