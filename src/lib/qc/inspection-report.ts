import type { PoolClient } from "pg";
import { failedPiecesOf, judgeSample, LEVELS, type AcceptancePlan, type SampleResult } from "@/lib/qc/acceptance";
import { isOutOfTolerance, summarizePieces, type PieceDefect, type PieceItem, type PieceOutcome } from "@/lib/qc/pieces";
import { stageLabels } from "@/lib/manufacturing";

export const REPORT_STAGES: Record<string, string> = { inline: "Inline QC", midline: "Midline QC", final: "Final QC", raw_material: "Raw material QC", component: "Component QC", white_goods: "White goods QC" };
export type ReportCheck = { name: string; target: string | null; cells: { piece: number; text: string; result: "pass" | "fail" | "na" }[]; failed: number; notes: string[] };
export type InspectionReport = {
  /** Set when the whole lot was judged on a sample. */
  sample: (SampleResult & { lotSize: number; level: string; correction: string | null }) | null;
  id: string; number: string; stage: string; stageName: string; status: string; reinspection: boolean; decided: boolean;
  company: { name: string; address: string | null };
  product: { id: string; name: string; sku: string; material: string | null; finish: string | null; size: string | null };
  order: { number: string; quantity: number; batch: string | null; customer: string | null; progress: number | null };
  drawing: { id: string; number: string; version: string; fileName: string | null; mimeType: string | null } | null;
  inspector: string | null; place: string | null; submittedAt: string | null;
  totals: { inspected: number; accepted: number; rework: number; rejected: number };
  verdict: { label: string; tone: "ok" | "warn" | "bad"; text: string };
  outcomes: PieceOutcome[]; checks: ReportCheck[];
  defects: { no: number; piece: number; code: string; category: string; severity: string; description: string; action: string; x: number | null; y: number | null; photoId: string | null }[];
  photos: { id: string; piece: number | null; defect: boolean; caption: string; takenAt: string; by: string | null }[];
  tests: { title: string; code: string; result: string; value: string | null; note: string | null }[];
  followUp: { number: string; kind: "Rework" | "Rejection"; status: string; quantity: number }[];
  signatures: { name: string; meaning: string; reason: string | null; at: string }[];
};
const words = (s: string) => s.replaceAll("_", " ");
const ACTIONS: Record<string, string> = { rework: "Repair", scrap_reject: "Scrap", concession: "Accept as is" };
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export class ReportNotReady extends Error {}

/** Everything one inspection report shows. The screen and the PDF both use this, so they always say the same thing. */
export async function loadInspectionReport(client: PoolClient, tenantId: string, id: string): Promise<InspectionReport | null> {
  const rows = async (sql: string) => (await client.query(sql, [tenantId, id])).rows;
  const [i] = await rows(`SELECT i.*,c.name company_name,c.address company_address,p.name product_name,p.sku,p.material,p.finish,p.length_mm,p.width_mm,p.height_mm,
      o.order_number,cu.name customer_name,oi.ordered_quantity,oi.batch_number,u.full_name inspector_name,f.name floor_name,d.name department_name,
      pd.drawing_number,pd.version drawing_version,pd.file_name drawing_file,pd.mime_type drawing_mime
    FROM qc_inspections i JOIN companies c ON c.id=i.tenant_id JOIN products p ON p.id=i.product_id AND p.tenant_id=i.tenant_id
    JOIN production_orders o ON o.id=i.order_id AND o.tenant_id=i.tenant_id JOIN production_order_items oi ON oi.id=i.order_item_id AND oi.tenant_id=i.tenant_id
    LEFT JOIN customers cu ON cu.id=o.customer_id AND cu.tenant_id=i.tenant_id LEFT JOIN users u ON u.id=i.inspector_id
    LEFT JOIN factory_floors f ON f.id=i.floor_id AND f.tenant_id=i.tenant_id LEFT JOIN factory_departments d ON d.id=i.department_id AND d.tenant_id=i.tenant_id
    LEFT JOIN product_drawings pd ON pd.id=i.drawing_id AND pd.tenant_id=i.tenant_id WHERE i.tenant_id=$1 AND i.id=$2`);
  if (!i) return null;
  if (["draft", "assigned", "in_progress"].includes(i.status)) throw new ReportNotReady("The report is ready once the inspection has been submitted.");

  const items = await rows(`SELECT id,piece_number,item_name,item_type,result,measured_value,nominal_value,tolerance_mm,unit,remarks FROM qc_inspection_items WHERE tenant_id=$1 AND inspection_id=$2 ORDER BY piece_number,item_name`);
  const defects = await rows(`SELECT id,piece_number,defect_code,defect_category,severity,description,action_recommended,cad_x,cad_y FROM qc_defects WHERE tenant_id=$1 AND inspection_id=$2 ORDER BY piece_number,created_at,id`);
  const photos = await rows(`SELECT e.id,e.piece_number,e.defect_id,e.evidence_type,e.photo_category,e.server_received_at,u.full_name FROM qc_evidence e LEFT JOIN users u ON u.id=e.created_by
    WHERE e.tenant_id=$1 AND e.inspection_id=$2 AND e.evidence_type IN ('inspection_photo','defect_photo') ORDER BY e.piece_number NULLS FIRST,e.server_received_at`);
  const tests = await rows(`SELECT t.title,t.test_code,t.unit,r.result,r.measured_value,r.observation FROM qc_test_results r JOIN qc_test_templates t ON t.id=r.template_id AND t.tenant_id=r.tenant_id
    WHERE r.tenant_id=$1 AND r.inspection_id=$2 ORDER BY t.test_code`);
  const followUp = await rows(`SELECT rework_number number,'Rework' kind,rework_status status,affected_quantity quantity FROM rework_orders WHERE tenant_id=$1 AND original_inspection_id=$2
    UNION ALL SELECT rejection_number,'Rejection',disposition_status,quantity FROM qc_rejections WHERE tenant_id=$1 AND inspection_id=$2 ORDER BY 1`);
  const signatures = (await client.query(`SELECT changes,created_at FROM audit_logs WHERE tenant_id=$1 AND entity_type='qc_inspection' AND entity_id=$2::text AND action='ELECTRONIC_SIGNATURE' ORDER BY created_at`, [tenantId, id])).rows;

  const pieces: (PieceItem & { unit: string | null; remarks: string | null })[] = items.map((x) => ({ ...x, reviewed: true, measured_value: num(x.measured_value), nominal_value: num(x.nominal_value), tolerance_mm: num(x.tolerance_mm) }));
  const listed: string[] = (i.quality_requirements?.checklist?.items || []).map((x: { name: string }) => x.name);
  const names = [...new Set(pieces.map((p) => p.item_name))];
  const rank = (name: string) => { const at = listed.indexOf(name); return at >= 0 ? at : listed.length + (pieces.find((p) => p.item_name === name)?.item_type === "measurement" ? 0 : 1); };
  names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, undefined, { numeric: true }));
  const checks = names.map((name): ReportCheck => {
    const mine = pieces.filter((p) => p.item_name === name), first = mine[0], measured = first.item_type === "measurement";
    return { name, target: measured && first.nominal_value !== null ? `${first.nominal_value} ${first.unit || "mm"}${first.tolerance_mm !== null ? ` ±${first.tolerance_mm}` : ""}` : null,
      cells: mine.map((p) => ({ piece: p.piece_number, result: isOutOfTolerance(p) ? "fail" : p.result, text: measured && p.measured_value !== null ? String(p.measured_value) : p.result === "na" ? "N/A" : p.result === "pass" ? "Pass" : "Fail" })),
      failed: mine.filter((p) => p.result === "fail").length, notes: [...new Set(mine.flatMap((p) => (p.remarks ? [`Piece ${p.piece_number}: ${p.remarks}`] : [])))] };
  });

  const photoOf = (d: { id: string; piece_number: number }) => (photos.find((p) => p.defect_id === d.id) || photos.find((p) => p.evidence_type === "defect_photo" && !p.defect_id && p.piece_number === d.piece_number))?.id || null;
  const bad = i.rework_quantity + i.rejected_quantity, decided = ["approved", "rework_required", "rejected"].includes(i.status);
  const verdict: InspectionReport["verdict"] = i.status === "approved"
    ? { label: "Passed", tone: "ok", text: i.stage === "inline" ? "The first pieces are cleared and production may run." : i.stage === "midline" ? "The line may continue to Final QC." : "Accepted by the QA manager." }
    : i.status === "rework_required" ? { label: "Sent for rework", tone: "warn", text: "Repairs must pass reinspection before the line moves on." }
    : i.status === "rejected" ? { label: "Rejected", tone: "bad", text: "The process must be corrected and the check repeated." }
    : { label: "Waiting for decision", tone: "warn", text: bad ? "Problems were found. A QA manager has not decided yet." : "All pieces were good. A QA manager has not signed yet." };
  const plan = !i.is_reinspection && (i.quality_requirements?.acceptance as AcceptancePlan | undefined);
  const sample = plan ? { ...judgeSample(plan, defects as { piece_number: number; severity: string }[], failedPiecesOf(items as { piece_number: number; result: string }[])), lotSize: plan.lotSize, level: LEVELS[plan.level].label, correction: plan.correction || null } : null;
  if (sample && i.status === "approved") verdict.text = `The sample was within its limits, so the lot of ${sample.lotSize} is accepted, less the bad pieces found.`;
  if (sample && ["rework_required", "rejected"].includes(i.status)) verdict.text = `The whole lot of ${sample.lotSize} is held. It must be sorted or corrected and checked again.`;
  const size = [i.length_mm, i.width_mm, i.height_mm];
  return {
    id, number: i.inspection_number, stage: i.stage, stageName: REPORT_STAGES[i.stage] || stageLabels[i.stage] || "Inspection", status: words(i.status), reinspection: !!i.is_reinspection, decided,
    company: { name: i.company_name, address: i.company_address },
    product: { id: i.product_id, name: i.product_name, sku: i.sku, material: i.material, finish: i.finish, size: size.every(Boolean) ? `${size.join(" × ")} mm` : null },
    order: { number: i.order_number, quantity: i.ordered_quantity, batch: i.batch_number, customer: i.customer_name, progress: i.stage === "midline" ? i.production_progress_pct : null },
    drawing: i.drawing_id ? { id: i.drawing_id, number: i.drawing_number, version: i.drawing_version, fileName: i.drawing_file, mimeType: i.drawing_mime } : null,
    inspector: i.inspector_name, place: [i.floor_name, i.department_name].filter(Boolean).join(", ") || null, submittedAt: i.submitted_at ? new Date(i.submitted_at).toISOString() : null,
    totals: { inspected: i.inspected_quantity, accepted: i.accepted_quantity, rework: i.rework_quantity, rejected: i.rejected_quantity }, verdict, sample,
    outcomes: summarizePieces(i.inspected_quantity, pieces, defects as unknown as PieceDefect[]).outcomes, checks,
    defects: defects.map((d, n) => ({ no: n + 1, piece: d.piece_number, code: d.defect_code, category: d.defect_category, severity: d.severity, description: d.description, action: ACTIONS[d.action_recommended] || d.action_recommended, x: num(d.cad_x), y: num(d.cad_y), photoId: photoOf(d as { id: string; piece_number: number }) })),
    photos: photos.map((p) => ({ id: p.id, piece: p.piece_number, defect: p.evidence_type === "defect_photo", caption: [p.piece_number ? `Piece ${p.piece_number}` : "", p.evidence_type === "defect_photo" ? "defect" : p.photo_category ? words(p.photo_category) : ""].filter(Boolean).join(", "), takenAt: new Date(p.server_received_at).toISOString(), by: p.full_name })),
    tests: tests.map((t) => ({ title: t.title, code: t.test_code, result: t.result, value: t.measured_value !== null ? `${Number(t.measured_value)} ${t.unit || ""}`.trim() : null, note: t.observation })),
    followUp: followUp.map((f) => ({ ...f, status: words(f.status) })) as InspectionReport["followUp"],
    signatures: signatures.map((s) => ({ name: s.changes.signedBy, meaning: s.changes.meaning, reason: s.changes.reason, at: new Date(s.created_at).toISOString() })),
  };
}
