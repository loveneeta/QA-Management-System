/** Plain names for order statuses, shared by every screen. */
export const orderLabel = (s: string) => ({ pending_inline_qc: "Waiting for inline QC", in_production: "In production", ready_for_dispatch: "Ready for dispatch", partially_dispatched: "Partly dispatched", completed: "Completed", on_hold: "On hold", cancelled: "Cancelled", draft: "Draft" }[s] || s.replaceAll("_", " "));
