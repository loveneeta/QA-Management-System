"use client";

import { useState } from "react";
import { STANDARD_DEFECTS } from "@/lib/quality/defect-catalog";

type DefectType = { code: string; label: string; category: string; active: boolean };
export function DefectCatalogPanel({ types, onSaved }: { types: DefectType[]; onSaved: () => void }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  async function toggle(type: DefectType) {
    setBusy(type.code); setError("");
    try {
      const response = await fetch("/api/quality", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "taxonomy", code: type.code, label: type.label, category: type.category, active: !type.active }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not update defect type.");
      onSaved();
    } catch (e) { setError(String(e)); } finally { setBusy(""); }
  }
  return <section className="space-y-3 rounded-xl border bg-white p-4 sm:p-6">
    <div><h2 className="text-xl font-semibold">Defect types</h2>
      <p className="text-sm text-slate-600">Available for complaint reporting. Manage which types are active.</p></div>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    <div className="grid gap-2 sm:grid-cols-2">{types.map(type => {
      const example = STANDARD_DEFECTS.find(d => d.code === type.code)?.examples || type.category;
      return <div key={type.code} className="flex items-center justify-between gap-3 rounded-lg border p-3">
        <div><strong className="text-sm">{type.label}</strong><p className="text-xs text-slate-600">{example}</p></div>
        <button type="button" disabled={!!busy} onClick={()=>void toggle(type)}
          className={`rounded-lg px-3 py-2 text-xs font-semibold ${type.active ? "bg-teal-50 text-teal-800" : "border text-slate-600"}`}>
          {busy===type.code ? "Saving…" : type.active ? "Active · Disable" : "Inactive · Enable"}
        </button>
      </div>;
    })}</div>
  </section>;
}
