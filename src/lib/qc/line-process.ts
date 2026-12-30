/**
 * The quality gates one order line passes through, in the order a factory runs them:
 *
 *   materials accepted -> inline (first pieces) -> production -> midline (sample while producing) -> final
 *
 * - Inline: production stays on hold until the first pieces are all good against the current drawing.
 * - Midline: needs a cleared inline, samples only from pieces already made, and re-checks inline findings.
 * - Final: needs a passed midline and no open rework.
 *
 * This file is pure so that the server rules and the screens cannot disagree.
 */
import { nextStep, stageLabels } from "@/lib/manufacturing";

export const FIRST_PIECES = 5;
export type GateStage = "inline" | "midline";
export type GateStatus = "not_required" | "not_started" | "inspecting" | "awaiting_decision" | "rework" | "repeat" | "passed";

export type LineInspection = {
  id: string; stage: string; inspection_number: string; status: string; is_reinspection: boolean; drawing_id: string | null;
  inspected_quantity: number; accepted_quantity: number; rework_quantity: number; rejected_quantity: number;
  production_progress_pct: number | null; created_at: string | Date;
};
export type LineRework = { id: string; rework_number: string; rework_status: string; original_inspection_id: string };
export type LineFinding = { defect_code: string; description: string; inspection_id: string };
export type LineInput = {
  orderedQuantity: number;
  route: { sourcing: string; steps: string[]; events: { step_index: number; outcome: string }[] } | null;
  currentDrawing: { id: string; drawing_number: string; version: string } | null;
  inspections: LineInspection[];
  rework: LineRework[];
  findings: LineFinding[];
};
export type Gate = {
  status: GateStatus;
  inspectionId: string | null;
  inspectionNumber: string | null;
  /** Reinspections in progress, so the screen can open them directly. */
  openReinspectionId: string | null;
  openRework: { id: string; number: string; status: string }[];
  progressPct: number | null;
  /** The drawing was revised after these pieces were checked. */
  drawingChanged: boolean;
};
export type LineProcess = {
  inline: Gate; midline: Gate;
  inlineRequired: boolean; midlineRequired: boolean;
  materialsWaiting: string[];
  findings: { defect_code: string; description: string }[];
  /** Why each check cannot start now, or null when it can. */
  blocked: Record<GateStage | "final", string | null>;
  current: "materials" | GateStage | "final";
};

const REWORK_DONE = new Set(["closed", "reinspection_passed", "rejected"]);
const MATERIAL_STEPS = ["supplier_qc", "incoming_goods", "hardware", "raw_material"];
const byAge = (a: LineInspection, b: LineInspection) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime();

function evaluateGate(stage: GateStage, required: boolean, input: LineInput): Gate {
  // A discarded inspection never happened, as far as the line is concerned.
  const all = input.inspections.filter((i) => i.stage === stage && i.status !== "cancelled").sort(byAge);
  const primary = all.filter((i) => !i.is_reinspection).at(-1);
  const empty = { inspectionId: null, inspectionNumber: null, openReinspectionId: null, openRework: [], progressPct: null, drawingChanged: false };
  if (!primary) return { ...empty, status: required ? "not_started" : "not_required" };

  const stageIds = new Set(all.map((i) => i.id));
  const rework = input.rework.filter((r) => stageIds.has(r.original_inspection_id));
  const open = rework.filter((r) => !REWORK_DONE.has(r.rework_status));
  const started = new Date(primary.created_at).getTime();
  // Pieces found bad when this check (or its reinspections) ran, not in an earlier attempt.
  const currentIds = new Set(all.filter((i) => i.id === primary.id || (i.is_reinspection && new Date(i.created_at).getTime() >= started)).map((i) => i.id));
  const scrapped = primary.rejected_quantity > 0 || rework.some((r) => r.rework_status === "rejected" && currentIds.has(r.original_inspection_id));

  let status: GateStatus;
  if (["draft", "assigned", "in_progress"].includes(primary.status)) status = "inspecting";
  else if (["submitted", "under_review", "completed"].includes(primary.status)) status = "awaiting_decision";
  else if (primary.status === "rejected") status = "repeat";
  else if (open.length) status = "rework";
  else if (primary.status === "rework_required") {
    const repaired = rework.some((r) => currentIds.has(r.original_inspection_id));
    // Scrap in the first pieces means the set-up is not proven. At midline the scrap is replaced and handled as a rejection.
    status = stage === "inline" ? (scrapped || !repaired ? "repeat" : "passed") : (repaired || primary.rejected_quantity > 0 ? "passed" : "repeat");
  } else status = stage === "inline" && primary.accepted_quantity < primary.inspected_quantity ? "repeat" : "passed";

  return {
    status, inspectionId: primary.id, inspectionNumber: primary.inspection_number,
    openReinspectionId: all.filter((i) => i.is_reinspection && ["draft", "assigned", "in_progress", "submitted", "under_review", "completed"].includes(i.status)).at(-1)?.id || null,
    openRework: open.map((r) => ({ id: r.id, number: r.rework_number, status: r.rework_status })),
    progressPct: primary.production_progress_pct,
    drawingChanged: !!input.currentDrawing && primary.drawing_id !== input.currentDrawing.id,
  };
}

function openReason(name: string, gate: Gate): string | null {
  switch (gate.status) {
    case "inspecting": return `${gate.inspectionNumber} is still being inspected. Finish it first.`;
    case "awaiting_decision": return `${gate.inspectionNumber} is waiting for the QA manager's decision.`;
    case "rework": return `${name} rework is still open: ${gate.openRework.map((r) => r.number).join(", ")}. Repair and reinspect it first.`;
    default: return null;
  }
}

export function evaluateLine(input: LineInput): LineProcess {
  const steps = input.route?.steps || null;
  const midlineRequired = steps ? steps.includes("midline") : true;
  const inlineRequired = input.route ? input.route.sourcing === "in_house" : true;
  const next = steps ? nextStep(input.route!.events, steps) : 0;
  const materialsWaiting = steps ? MATERIAL_STEPS.filter((s) => steps.indexOf(s) >= next) : [];
  const inline = evaluateGate("inline", inlineRequired, input);
  const midline = evaluateGate("midline", midlineRequired, input);

  const inlineIds = new Set(input.inspections.filter((i) => i.stage === "inline").map((i) => i.id));
  const seen = new Set<string>();
  const findings = input.findings.filter((f) => inlineIds.has(f.inspection_id) && !seen.has(f.defect_code) && !!seen.add(f.defect_code))
    .map(({ defect_code, description }) => ({ defect_code, description }));

  const materials = materialsWaiting.length
    ? `Accept materials first: ${materialsWaiting.map((s) => stageLabels[s] || s).join(", ")}.` : null;
  const revision = input.currentDrawing ? `${input.currentDrawing.drawing_number} ${input.currentDrawing.version}` : "";
  // A supplier-made line has no first pieces of ours, but a check that was started must still finish.
  const inlineNeeded = inlineRequired || inline.status !== "not_required";
  const inlineGate = !inlineNeeded ? null
    : openReason("Inline", inline)
      || (inline.status === "not_started" ? "Inline QC of the first pieces has not been done." : null)
      || (inline.status === "repeat" ? `Inline ${inline.inspectionNumber} did not pass. Correct the process and repeat it on new first pieces.` : null)
      || (inline.drawingChanged ? `The drawing changed to ${revision} after inline ${inline.inspectionNumber}. Repeat inline on the new version.` : null);
  const midlineFinal = !midlineRequired && midline.status === "not_required" ? null
    : openReason("Midline", midline)
      || (midline.status === "not_started" ? "Midline QC has not been done." : null)
      || (midline.status === "repeat" ? `Midline ${midline.inspectionNumber} did not pass. Correct the process and repeat it.` : null)
      || (midline.drawingChanged ? `The drawing changed to ${revision} after midline ${midline.inspectionNumber}. Repeat midline on the new version.` : null);
  // A repeated inline must be settled too, but lines that finished midline before these rules existed need no inline record.
  const inlineFinal = inline.status === "not_started" ? null : inlineGate;

  const blocked = {
    inline: materials || openReason("Inline", inline),
    midline: materials || inlineGate || openReason("Midline", midline),
    final: inlineFinal || midlineFinal,
  };
  const current = materialsWaiting.length && inline.status === "not_started" ? "materials"
    : inlineGate ? "inline" : midlineFinal ? "midline" : "final";
  return { inline, midline, inlineRequired, midlineRequired, materialsWaiting, findings, blocked, current };
}

/** True when starting inline would repeat a check that already cleared the line, so a reason is needed. */
export const isInlineRepeat = (line: LineProcess) => line.inline.status === "passed" && !line.inline.drawingChanged;

export const piecesMade = (ordered: number, progressPct: number) => Math.min(ordered, Math.ceil((ordered * progressPct) / 100));

export type SamplingRule = { rule_type: string; fixed_quantity?: number | null; percentage?: number | string | null; batch_sample_size?: number | null; milestone_percentage?: number | string | null };

/** Midline sample. The rule is applied to the pieces made so far, because pieces not yet made cannot be checked. */
export function midlineSample(rule: SamplingRule | null, made: number, manual: number): number {
  const share = (pct: unknown) => Math.ceil((made * Number(pct)) / 100);
  const size = !rule || rule.rule_type === "manual" ? manual
    : rule.rule_type === "fixed_quantity" ? Number(rule.fixed_quantity)
    : rule.rule_type === "percentage" ? share(rule.percentage)
    : rule.rule_type === "batch" ? Number(rule.batch_sample_size)
    : share(rule.milestone_percentage);
  // A rule asking for more than exists means "check all of them". A typed number is kept so the mistake is reported.
  return rule && rule.rule_type !== "manual" ? Math.min(Math.max(1, size || 0), made) : size;
}
