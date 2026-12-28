import type { PoolClient } from "pg";
import { z } from "zod";
import { Refused } from "@/lib/api/handler";
import { isoReady } from "@/lib/iso/suppliers";
import { NOT_READY } from "@/lib/operations/ready";

export async function needIso(c: PoolClient) { if (!(await isoReady(c))) throw new Refused(NOT_READY, 409); }

const id = z.string().uuid(), day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/), line = (n: number, min = 2) => z.string().trim().min(min).max(n), free = (n: number) => z.string().trim().max(n).nullish().transform((v) => v || "");
export const isoAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("starters") }),
  z.object({ action: z.literal("document"), id: id.optional(), code: line(40), title: line(200), kind: z.enum(["policy", "procedure", "specification", "manual"]), body: line(60000, 10) }),
  z.object({ action: z.literal("approveDocument"), id, password: z.string().max(200) }),
  z.object({ action: z.literal("assign"), id, userIds: z.array(id).min(1).max(500), dueDate: day }),
  z.object({ action: z.literal("read"), id }),
  z.object({ action: z.literal("objective"), id: id.optional(), title: line(200), measure: line(300), target: line(200, 1), current: free(200), ownerId: id, dueDate: day, status: z.enum(["active", "achieved", "retired"]).default("active") }),
  z.object({ action: z.literal("risk"), id: id.optional(), title: line(300), category: line(100), likelihood: z.coerce.number().int().min(1).max(5), severity: z.coerce.number().int().min(1).max(5), mitigation: line(3000), ownerId: id, dueDate: day, status: z.enum(["open", "mitigating", "verified", "closed"]).default("open"), verification: free(2000) }),
  z.object({ action: z.literal("audit"), id: id.optional(), title: line(200), scope: line(2000), plannedDate: day, auditorId: id }),
  z.object({ action: z.literal("closeAudit"), id, conclusion: line(4000, 5) }),
  z.object({ action: z.literal("finding"), id: id.optional(), auditId: id, description: line(3000, 5), severity: z.enum(["minor", "major", "critical"]), ownerId: id, dueDate: day }),
  z.object({ action: z.literal("closeFinding"), id, note: line(3000, 5) }),
  z.object({ action: z.literal("review"), id: id.optional(), periodStart: day, periodEnd: day, summary: line(10000, 10) }),
  z.object({ action: z.literal("closeReview"), id, password: z.string().max(200) }),
  z.object({ action: z.literal("reviewAction"), id: id.optional(), reviewId: id, description: line(2000, 5), ownerId: id, dueDate: day }),
  z.object({ action: z.literal("doneReviewAction"), id, note: line(2000, 3) }),
  z.object({ action: z.literal("supplier"), supplierId: id, status: z.enum(["pending", "approved", "blocked"]), scope: line(1000), documentation: free(2000), sampleReview: free(2000), note: line(2000, 3) }),
  z.object({ action: z.literal("scar"), id: id.optional(), supplierId: id, issue: line(3000, 5), containment: free(3000), rootCause: free(3000), corrective: free(3000), preventive: free(3000), verification: free(3000), ownerId: id, dueDate: day, status: z.enum(["open", "action_submitted", "verified", "closed"]).default("open") }),
  z.object({ action: z.literal("feedback"), id: id.optional(), customerId: id, receivedOn: day, score: z.coerce.number().int().min(1).max(5), channel: z.enum(["email", "phone", "whatsapp", "visit", "survey", "other"]), comment: free(3000) }),
]);
export type IsoAction = z.infer<typeof isoAction>;

const rows = async (c: PoolClient, sql: string, v: unknown[]) => (await c.query(sql, v)).rows;
/** The figures a management review must look at, frozen when the review is saved. */
export async function reviewFigures(c: PoolClient, t: string, from: string, to: string) {
  return (await rows(c, `SELECT
    (SELECT count(*)::int FROM quality_cases WHERE tenant_id=$1 AND kind='complaint' AND created_at>=$2::date AND created_at<$3::date+1) complaints,
    (SELECT count(*)::int FROM quality_cases WHERE tenant_id=$1 AND kind='capa' AND status<>'closed') "openCapas",
    (SELECT round(avg(score),1)::float FROM customer_feedback WHERE tenant_id=$1 AND received_on BETWEEN $2 AND $3) "customerScore",
    (SELECT coalesce(sum(inspected_quantity),0)::int FROM qc_inspections WHERE tenant_id=$1 AND parent_inspection_id IS NULL AND status IN ('approved','rework_required','rejected') AND created_at>=$2::date AND created_at<$3::date+1) "piecesInspected",
    (SELECT coalesce(sum(accepted_quantity),0)::int FROM qc_inspections WHERE tenant_id=$1 AND parent_inspection_id IS NULL AND status IN ('approved','rework_required','rejected') AND created_at>=$2::date AND created_at<$3::date+1) "goodFirstTime",
    (SELECT count(*)::int FROM audit_findings WHERE tenant_id=$1 AND closed_at IS NULL) "openFindings",
    (SELECT count(*)::int FROM internal_audits WHERE tenant_id=$1 AND status='closed' AND closed_at>=$2::date AND closed_at<$3::date+1) "auditsClosed",
    (SELECT count(*)::int FROM supplier_scars WHERE tenant_id=$1 AND status<>'closed') "openSupplierIssues",
    (SELECT count(*)::int FROM quality_risks WHERE tenant_id=$1 AND status IN ('open','mitigating') AND likelihood*severity>=12) "highRisks",
    (SELECT count(*)::int FROM quality_objectives WHERE tenant_id=$1 AND status='active') "activeObjectives",
    (SELECT count(*)::int FROM management_review_actions WHERE tenant_id=$1 AND completed_at IS NULL) "openReviewActions"`, [t, from, to]))[0];
}

export type Clause = { clause: string; title: string; need: string; ok: boolean; found: string; href: string };
/** What an ISO 9001 auditor asks to see, and whether this company has a record of it. It never says the record is good enough. */
export async function readiness(c: PoolClient, t: string): Promise<Clause[]> {
  const n = (await rows(c, `SELECT
    (SELECT count(*)::int FROM controlled_documents WHERE tenant_id=$1 AND status='approved' AND kind='policy' AND title ILIKE '%scope%') scope,
    (SELECT count(*)::int FROM controlled_documents WHERE tenant_id=$1 AND status='approved' AND kind='policy' AND title ILIKE '%policy%') policy,
    (SELECT count(*)::int FROM controlled_documents WHERE tenant_id=$1 AND status='approved' AND kind<>'policy') procedures,
    (SELECT count(*)::int FROM quality_risks WHERE tenant_id=$1) risks, (SELECT count(*)::int FROM quality_objectives WHERE tenant_id=$1 AND status='active') objectives,
    (SELECT count(*)::int FROM measuring_tools WHERE tenant_id=$1 AND status='active') tools,
    (SELECT count(*)::int FROM measuring_tools m WHERE m.tenant_id=$1 AND m.status='active' AND NOT EXISTS (SELECT 1 FROM (SELECT * FROM tool_calibrations x WHERE x.tenant_id=$1 AND x.tool_id=m.id ORDER BY x.calibrated_on DESC,x.created_at DESC LIMIT 1) k WHERE k.result='pass' AND k.due_on>=current_date)) "badTools",
    (SELECT count(*)::int FROM training_assignments WHERE tenant_id=$1 AND completed_at IS NOT NULL) trained, (SELECT count(*)::int FROM training_assignments WHERE tenant_id=$1 AND completed_at IS NULL AND due_date<current_date) "lateTraining",
    (SELECT count(*)::int FROM manufacturing_suppliers WHERE tenant_id=$1) suppliers, (SELECT count(*)::int FROM manufacturing_suppliers s WHERE s.tenant_id=$1 AND NOT EXISTS (SELECT 1 FROM supplier_qualifications q WHERE q.tenant_id=$1 AND q.supplier_id=s.id AND q.status<>'pending')) undecided,
    (SELECT count(DISTINCT coalesce(product_id,category_id))::int FROM qc_checklist_versions WHERE tenant_id=$1) checklists,
    (SELECT count(*)::int FROM qc_dispatch_clearances WHERE tenant_id=$1) releases, (SELECT count(*)::int FROM qc_rejections WHERE tenant_id=$1 AND disposition_status='pending_disposition') undisposed,
    (SELECT count(*)::int FROM customer_feedback WHERE tenant_id=$1 AND received_on>current_date-365) feedback,
    (SELECT count(*)::int FROM internal_audits WHERE tenant_id=$1 AND status='closed' AND closed_at>now()-interval '1 year') audits, (SELECT count(*)::int FROM management_reviews WHERE tenant_id=$1 AND status='closed' AND closed_at>now()-interval '1 year') reviews,
    (SELECT count(*)::int FROM quality_cases WHERE tenant_id=$1 AND kind='capa') capas, (SELECT count(*)::int FROM quality_cases WHERE tenant_id=$1 AND kind='capa' AND status NOT IN ('resolved','closed') AND due_date<current_date) "lateCapas"`, [t]))[0] as Record<string, number>;
  const count = (v: number, one: string, many = `${one}s`) => (v ? `${v} ${v === 1 ? one : many}` : `No ${many}`);
  return [
    { clause: "4.3", title: "Scope", need: "An approved document that says what the quality system covers", ok: n.scope > 0, found: count(n.scope, "approved document"), href: "documents" },
    { clause: "5.2", title: "Quality policy", need: "An approved policy", ok: n.policy > 0, found: count(n.policy, "approved policy", "approved policies"), href: "documents" },
    { clause: "6.1", title: "Risks and opportunities", need: "A list of risks with owners and actions", ok: n.risks > 0, found: count(n.risks, "risk"), href: "risks" },
    { clause: "6.2", title: "Quality objectives", need: "Measured targets with owners and dates", ok: n.objectives > 0, found: count(n.objectives, "active objective"), href: "objectives" },
    { clause: "7.1.5", title: "Measuring tools", need: "Every tool listed and in date", ok: n.tools > 0 && !n.badTools, found: n.tools ? `${count(n.tools, "tool")}, ${n.badTools} out of date` : "No tools", href: "/qc/tools" },
    { clause: "7.2", title: "Training", need: "Proof that people read and understood the procedures", ok: n.trained > 0 && !n.lateTraining, found: `${count(n.trained, "completed record")}, ${n.lateTraining} overdue`, href: "training" },
    { clause: "7.5", title: "Procedures", need: "Approved, version-controlled procedures", ok: n.procedures > 0, found: count(n.procedures, "approved procedure"), href: "documents" },
    { clause: "8.4", title: "Suppliers", need: "A decision on every supplier", ok: n.suppliers > 0 && !n.undecided, found: n.suppliers ? `${count(n.suppliers, "supplier")}, ${n.undecided} without a decision` : "No suppliers", href: "suppliers" },
    { clause: "8.5", title: "Work instructions", need: "Approved checklists for what you make", ok: n.checklists > 0, found: count(n.checklists, "approved checklist"), href: "/qc/checklists" },
    { clause: "8.6", title: "Release of goods", need: "Signed releases after final inspection", ok: n.releases > 0, found: count(n.releases, "release"), href: "/workspace/final_qc" },
    { clause: "8.7", title: "Rejected goods", need: "A decision on every rejected piece", ok: !n.undisposed, found: `${n.undisposed} waiting for a decision`, href: "/workspace/rework" },
    { clause: "9.1.2", title: "Customer satisfaction", need: "Customer feedback in the last 12 months", ok: n.feedback > 0, found: count(n.feedback, "record"), href: "feedback" },
    { clause: "9.2", title: "Internal audit", need: "An audit finished in the last 12 months", ok: n.audits > 0, found: count(n.audits, "finished audit"), href: "audits" },
    { clause: "9.3", title: "Management review", need: "A signed review in the last 12 months", ok: n.reviews > 0, found: count(n.reviews, "signed review"), href: "reviews" },
    { clause: "10.2", title: "Corrective action", need: "CAPA records with none overdue", ok: n.capas > 0 && !n.lateCapas, found: `${count(n.capas, "CAPA")}, ${n.lateCapas} overdue`, href: "/quality" },
  ];
}
