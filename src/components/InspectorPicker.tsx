"use client";
import { useEffect, useState } from "react";

type Person = { id: string; full_name: string; open: number };
/** Lets a manager give an inspection to an inspector. Other roles see nothing: they do the inspections they start. */
export function InspectorPicker({ show, value, onChange, required, exclude }: { show: boolean; value: string; onChange: (id: string) => void; required?: boolean; exclude?: string }) {
  const [people, setPeople] = useState<Person[]>([]), [me, setMe] = useState("");
  useEffect(() => { if (!show) return; let live = true; fetch("/api/qc/inspectors", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (live && d) { setPeople(d.inspectors); setMe(d.me); } }).catch(() => {}); return () => { live = false; }; }, [show]);
  if (!show) return null;
  return <label className="field">Inspector<select value={value} required={required} onChange={(e) => onChange(e.target.value)}><option value="">{required ? "Choose" : "I will do it"}</option>
    {people.filter((p) => p.id !== exclude && (required || p.id !== me)).map((p) => <option key={p.id} value={p.id}>{p.full_name}{p.open ? `, ${p.open} open` : ""}</option>)}</select></label>;
}
