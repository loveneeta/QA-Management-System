/**
 * Accepting a whole lot from a sample. Sizes and limits are the single sampling, normal inspection plans of
 * ANSI/ASQ Z1.4 (ISO 2859-1), general inspection level II, for the lot sizes where every column has its own plan.
 * Shared by the server and the screens. The database applies the same limits again before it lets a lot be dispatched.
 */
export type AcceptanceLevel = "normal" | "strict";
export type Limits = { critical: number; major: number; minor: number };
export type AcceptancePlan = { lotSize: number; level: AcceptanceLevel; code: string; sample: number; measure: number; limits: Limits; correction?: string };

export const LEVELS: Record<AcceptanceLevel, { label: string; major: number; minor: number }> = {
  normal: { label: "Normal", major: 2.5, minor: 4 }, strict: { label: "Strict", major: 1.5, minor: 2.5 },
};
/** Largest pieces in the lot, code letter, sample, accept numbers at 1.5, 2.5 and 4.0, and pieces to measure (special level S-2). */
const ROWS = [
  { upTo: 280, code: "G", sample: 32, accept: { 1.5: 1, 2.5: 2, 4: 3 }, measure: 5 }, { upTo: 500, code: "H", sample: 50, accept: { 1.5: 2, 2.5: 3, 4: 5 }, measure: 5 },
  { upTo: 1200, code: "J", sample: 80, accept: { 1.5: 3, 2.5: 5, 4: 7 }, measure: 5 }, { upTo: 3200, code: "K", sample: 125, accept: { 1.5: 5, 2.5: 7, 4: 10 }, measure: 8 },
  { upTo: 10000, code: "L", sample: 200, accept: { 1.5: 7, 2.5: 10, 4: 14 }, measure: 8 }, { upTo: 35000, code: "M", sample: 315, accept: { 1.5: 10, 2.5: 14, 4: 21 }, measure: 8 },
] as const;
export const SMALLEST_LOT = 151, LARGEST_LOT = 35000;

export function acceptancePlan(lotSize: number, level: AcceptanceLevel): AcceptancePlan | null {
  if (!Number.isInteger(lotSize) || lotSize < SMALLEST_LOT || lotSize > LARGEST_LOT) return null;
  const row = ROWS.find((r) => lotSize <= r.upTo)!, { major, minor } = LEVELS[level], accept = row.accept as Record<number, number>;
  return { lotSize, level, code: row.code, sample: row.sample, measure: row.measure, limits: { critical: 0, major: accept[major], minor: accept[minor] } };
}

/** What a lot may do next, given how many samples of it have already failed. */
export function samplingOptions(lotSize: number, failures: number): { levels: AcceptanceLevel[]; reason: string | null } {
  if (lotSize < SMALLEST_LOT) return { levels: [], reason: `Lots under ${SMALLEST_LOT} pieces are checked piece by piece.` };
  if (lotSize > LARGEST_LOT) return { levels: [], reason: `This lot is over ${LARGEST_LOT.toLocaleString("en-IN")} pieces. Split large orders into lots when you create them.` };
  if (failures >= 2) return { levels: [], reason: "Two samples of this lot have failed, so every piece must be checked." };
  return { levels: failures ? ["strict"] : ["normal", "strict"], reason: null };
}

type SampleDefect = { piece_number: number; severity: string };
export type SampleResult = { found: Limits; limits: Limits; passed: boolean; over: (keyof Limits)[] };
/** Counts bad pieces, each once under its worst defect. A piece that failed a check with no defect logged counts as major. */
export function judgeSample(plan: Pick<AcceptancePlan, "limits">, defects: SampleDefect[], failedPieces: number[] = []): SampleResult {
  const order = ["minor", "major", "critical"], worst = new Map<number, string>();
  for (const d of defects) if (order.indexOf(d.severity) > order.indexOf(worst.get(d.piece_number) || "")) worst.set(d.piece_number, d.severity);
  for (const piece of failedPieces) if (!worst.has(piece)) worst.set(piece, "major");
  const count = (s: string) => [...worst.values()].filter((v) => v === s).length;
  const found = { critical: count("critical"), major: count("major"), minor: count("minor") };
  const over = (["critical", "major", "minor"] as const).filter((s) => found[s] > plan.limits[s]);
  return { found, limits: plan.limits, passed: !over.length, over };
}
export const failedPiecesOf = (items: { piece_number: number; result: string; reviewed?: boolean }[]) =>
  [...new Set(items.filter((i) => i.result === "fail" && i.reviewed !== false).map((i) => i.piece_number))];
export const describeLimits = (l: Limits) => `no critical, up to ${l.major} major and up to ${l.minor} minor`;
