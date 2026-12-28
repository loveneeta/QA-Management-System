"use client";

import { useState, type FormEvent } from "react";
import { Dialog } from "@/components/Dialog";

type Product = { id: string; sku: string; name: string; description: string | null; construction_specs?: string | null; material: string | null; finish: string | null; length_mm: number | null; width_mm: number | null; height_mm: number | null; weight_kg?: number | string | null; tolerance_mm: number | string | null; status: string; category_id: string | null };

export function ProductEditor({ product: p, categories, onClose, onSaved }: { product: Product; categories: { id: string; name: string; code: string }[]; onClose: () => void; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const fd = new FormData(e.currentTarget), text = (k: string) => String(fd.get(k) || "").trim() || null, number = (k: string) => (fd.get(k) ? Number(fd.get(k)) : null);
    setBusy(true); setError("");
    try {
      const r = await fetch(`/api/products/${p.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: text("name"), categoryId: text("categoryId"), description: text("description"), constructionSpecs: text("constructionSpecs"), material: text("material"), finish: text("finish"),
        lengthMm: number("lengthMm"), widthMm: number("widthMm"), heightMm: number("heightMm"), weightKg: number("weightKg"), toleranceMm: number("toleranceMm"), status: fd.get("active") ? "active" : "inactive" }) });
      const d = await r.json(); if (!r.ok) throw new Error(d.error || "The product was not saved."); onSaved(); onClose();
    } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  }
  const n = (label: string, name: string, value: unknown, step = "1") => <label className="field">{label}<input type="number" name={name} min={step} step={step} defaultValue={value === null || value === undefined ? "" : Number(value)}/></label>;
  return <Dialog title={`Edit ${p.sku}`} onClose={onClose} wide><form className="space-y-4" onSubmit={(e) => void save(e)}>
    <div className="form-grid"><label className="field">Name<input name="name" required minLength={2} maxLength={255} defaultValue={p.name}/></label>
      <label className="field">Category<select name="categoryId" defaultValue={p.category_id || ""}><option value="">Uncategorized</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.code})</option>)}</select></label>
      <label className="field">Material<input name="material" maxLength={100} defaultValue={p.material || ""}/></label><label className="field">Finish<input name="finish" maxLength={100} defaultValue={p.finish || ""}/></label>
      {n("Length (mm)", "lengthMm", p.length_mm)}{n("Width (mm)", "widthMm", p.width_mm)}{n("Height (mm)", "heightMm", p.height_mm)}{n("Tolerance (± mm)", "toleranceMm", p.tolerance_mm, "0.01")}{n("Weight (kg)", "weightKg", p.weight_kg, "0.001")}</div>
    <label className="field">Description<textarea name="description" rows={2} defaultValue={p.description || ""}/></label>
    <label className="field">Construction details<textarea name="constructionSpecs" rows={3} maxLength={5000} placeholder="Joints, panels, hardware and how it is built" defaultValue={p.construction_specs || ""}/></label>
    <label className="check-row"><input type="checkbox" name="active" defaultChecked={p.status === "active"}/>In use. Turn this off to keep it out of new orders.</label>
    <p className="hint">New sizes apply to inspections started from now on. Inspections already open keep the sizes they started with.</p>
    {error && <p role="alert" className="alert is-error">{error}</p>}
    <div className="actions"><button className="btn is-primary" disabled={busy}>{busy ? "Saving…" : "Save product"}</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div></form></Dialog>;
}
