/** Works out what happens to each sampled piece from its checks and defects, so totals are never typed by hand. */
export type PieceItem = { id: string; piece_number: number; item_type?: string; item_name: string; result: "pass" | "fail" | "na"; reviewed: boolean;
  measured_value: number | null; nominal_value: number | null; tolerance_mm: number | null };
export type PieceDefect = { piece_number: number; action_recommended: "rework" | "scrap_reject" | "concession" };
export type PieceOutcome = "pending" | "accepted" | "rework" | "rejected";

const missing = (item: PieceItem) => !item.reviewed || (item.item_type === "measurement" && item.measured_value === null);
export const isOutOfTolerance = (item: Pick<PieceItem, "measured_value" | "nominal_value" | "tolerance_mm">) =>
  item.measured_value !== null && item.nominal_value !== null && item.tolerance_mm !== null &&
  Math.abs(item.measured_value - item.nominal_value) > item.tolerance_mm + 1e-9;

export function pieceOutcome(items: PieceItem[], defects: PieceDefect[]): PieceOutcome {
  if (defects.some((d) => d.action_recommended === "scrap_reject")) return items.some(missing) ? "pending" : "rejected";
  if (items.some(missing)) return "pending";
  return items.some((i) => i.result === "fail") || defects.some((d) => d.action_recommended === "rework") ? "rework" : "accepted";
}

export function summarizePieces(count: number, items: PieceItem[], defects: PieceDefect[]) {
  const itemsBy = new Map<number, PieceItem[]>(), defectsBy = new Map<number, PieceDefect[]>();
  for (const i of items) itemsBy.set(i.piece_number, [...(itemsBy.get(i.piece_number) || []), i]);
  for (const d of defects) defectsBy.set(d.piece_number, [...(defectsBy.get(d.piece_number) || []), d]);
  const outcomes = Array.from({ length: count }, (_, n) => pieceOutcome(itemsBy.get(n + 1) || [], defectsBy.get(n + 1) || []));
  const total = (o: PieceOutcome) => outcomes.filter((x) => x === o).length;
  return { outcomes, accepted: total("accepted"), rework: total("rework"), rejected: total("rejected"), pending: total("pending"),
    /** Failed pieces with nothing saying what is wrong or what to do about it. */
    undescribed: outcomes.flatMap((_, n) => (itemsBy.get(n + 1) || []).some((i) => i.reviewed && i.result === "fail") && !defectsBy.get(n + 1)?.length ? [n + 1] : []) };
}
