/**
 * Where the pieces of an order line are.
 *
 * A line is made of parts, such as a wooden top and iron legs, and the whole product they become. Each part has its own steps.
 * Pieces leave a step when somebody records them as done, and are then waiting at the next one. The whole product can only be
 * put together from parts that have finished all their steps, so the part that is furthest behind decides how many.
 *
 * This file is pure, so the server rules and the screens cannot disagree.
 */
import { FIRST_PIECES } from "@/lib/qc/line-process";

export type WorkStep = { id: string; name: string; grp: string; outside: boolean; checks: string[] };
export type WorkPart = { id: string; name: string; whole: boolean; steps: WorkStep[]; startStep: number; done: number[]; out: number[] };
export type StepView = { waiting: number; done: number; out: number };

const last = (p: WorkPart) => p.steps.length - 1;
/** Pieces that have finished every step of a part. A part that arrives finished has nothing left to do. */
export const finished = (p: WorkPart, entering: number) => (p.startStep > last(p) ? entering : p.done[last(p)] || 0);

/** Pieces that have reached the first step of a part. */
export function entering(part: WorkPart, parts: WorkPart[], ordered: number): number {
  const others = part.whole ? parts.filter((p) => !p.whole) : [];
  return others.length ? Math.min(...others.map((p) => finished(p, ordered))) : ordered;
}

/** What is waiting, done and outside at each step. Steps before the starting one were done before the piece came to us. */
export function stepViews(part: WorkPart, parts: WorkPart[], ordered: number): StepView[] {
  let come = entering(part, parts, ordered);
  return part.steps.map((_, i) => {
    if (i < part.startStep) return { waiting: 0, done: come, out: 0 };
    const done = part.done[i] || 0, out = part.out[i] || 0, view = { waiting: come - done - out, done, out }; come = done; return view;
  });
}

/** Until Inline QC has cleared the first pieces, no step may finish more than those first pieces. */
export const allowedNow = (view: StepView, ordered: number, cleared: boolean) => (cleared ? view.waiting : Math.max(0, Math.min(view.waiting, Math.min(FIRST_PIECES, ordered) - view.done - view.out)));

/** True when no step has more pieces than could have reached it. Used to refuse a correction that later work already depends on. */
export const adds = (parts: WorkPart[], ordered: number) => parts.every((p) => stepViews(p, parts, ordered).every((v) => v.waiting >= 0 && v.done >= 0 && v.out >= 0));

export function linePieces(parts: WorkPart[], ordered: number): number { const whole = parts.find((p) => p.whole)!; return finished(whole, entering(whole, parts, ordered)); }
