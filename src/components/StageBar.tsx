import type { Stage } from "@/lib/quality/case-stages";

/** Chevron progress bar for a record. Done and current stages are also announced in text. */
export function StageBar({ stages, current, label }: { stages: Stage[]; current: string; label: string }) {
  const active = stages.findIndex((s) => s.id === current);
  return <ol className="stage-bar" aria-label={label}>
    {stages.map((stage, index) => {
      const state = index < active ? "done" : index === active ? "current" : "upcoming";
      return <li key={stage.id} className={`stage-step is-${state}`} aria-current={state === "current" ? "step" : undefined}>
        <span>{stage.label}</span><span className="sr-only">{state === "done" ? " (done)" : state === "current" ? " (current stage)" : ""}</span>
      </li>;
    })}
  </ol>;
}
