export const COMPLAINT_TRANSITIONS: Record<string, readonly string[]> = {
  new: ['under_review'],
  under_review: ['verified', 'new'],
  verified: ['assigned'],
  assigned: ['in_progress'],
  in_progress: ['awaiting_qc'],
  awaiting_qc: ['resolved', 'in_progress'],
  resolved: ['closed', 'reopened'],
  closed: ['reopened'],
  reopened: ['under_review', 'assigned'],
  // Legacy tickets retain their previous status and can enter the new workflow.
  open: ['under_review'],
};

export function canTransitionComplaint(from: string, to: string): boolean {
  return COMPLAINT_TRANSITIONS[from]?.includes(to) ?? false;
}
