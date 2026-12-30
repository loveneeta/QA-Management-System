export type CaseKind = "complaint" | "capa";
export type Stage = { id: string; label: string };

export const COMPLAINT_STAGES: Stage[] = [
  { id: "new", label: "Reported" }, { id: "fixing", label: "Being fixed" }, { id: "check", label: "Ready to check" }, { id: "closed", label: "Closed" },
];
export const CAPA_STAGES: Stage[] = [
  { id: "open", label: "Open" }, { id: "assigned", label: "Assigned" }, { id: "resolved", label: "Resolved" }, { id: "closed", label: "Closed" },
];
export const INSPECTION_STAGES: Stage[] = [
  { id: "draft", label: "Draft" }, { id: "in_progress", label: "In progress" }, { id: "submitted", label: "QA review" }, { id: "decided", label: "Decided" },
];

/** Complaint board columns, the same four steps as the record page. Together they cover every status exactly once. */
export const COMPLAINT_COLUMNS: { id: string; label: string; statuses: string[] }[] = [
  { id: "new", label: "New", statuses: ["new", "reopened", "open", "under_review", "verified"] },
  { id: "fixing", label: "Being fixed", statuses: ["assigned", "in_progress"] },
  { id: "check", label: "Ready to check", statuses: ["awaiting_qc", "resolved"] },
  { id: "closed", label: "Closed", statuses: ["closed"] },
];
export const complaintStage = (status: string): string => COMPLAINT_COLUMNS.find((c) => c.statuses.includes(status))?.id || "new";
export function inspectionStage(status: string): string {
  if (["approved", "rework_required", "rejected"].includes(status)) return "decided";
  if (["submitted", "under_review", "completed"].includes(status)) return "submitted";
  return status === "in_progress" ? "in_progress" : "draft";
}

export const CAPA_TRANSITIONS: Record<string, readonly string[]> = {
  open: ["assigned"], assigned: ["resolved"], resolved: ["closed", "assigned"], closed: ["open"],
};
