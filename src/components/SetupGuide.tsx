"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CheckCircle2, ChevronRight, Circle } from "lucide-react";
import type { SetupStep } from "@/app/api/company/setup/route";

/** Shows what the company still needs. It disappears by itself when everything is in place. */
export function SetupGuide({ admin }: { admin: boolean }) {
  const [steps, setSteps] = useState<SetupStep[] | null>(null);
  useEffect(() => { const stop = new AbortController(); fetch("/api/company/setup", { cache: "no-store", signal: stop.signal }).then((r) => (r.ok ? r.json() : null)).then((d) => d && setSteps(d.steps)).catch(() => {}); return () => stop.abort(); }, []);
  const left = steps?.filter((s) => !s.done).length || 0;
  if (!steps || !left) return null;
  return <details className="panel setup-guide" open={left > 2}><summary><strong>Finish setting up</strong><span className="pill">{steps.length - left} of {steps.length} done</span></summary>
    <ul className="record-list mt-3">{steps.map((s) => {
      const mine = admin ? s.who === "admin" : s.who === "manager", text = <span><strong>{s.title}</strong><small>{s.detail}{!s.done && !mine && s.href ? `. For the ${s.who === "admin" ? "company admin" : "QA manager"}` : ""}</small></span>;
      const icon = s.done ? <CheckCircle2 size={18} className="is-done" aria-label="Done"/> : <Circle size={18} aria-label="Not done"/>;
      return <li key={s.id}>{s.href && mine && !s.done ? <Link href={s.href}>{icon}{text}<ChevronRight size={16} aria-hidden="true"/></Link> : <div className="setup-row">{icon}{text}</div>}</li>; })}</ul></details>;
}
