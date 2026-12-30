"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { Dialog } from "@/components/Dialog";

export type FormField = { name: string; label: string; type?: "text" | "email" | "textarea" | "number" | "date" | "select" | "checkbox"; value?: string | number | boolean | null; required?: boolean; options?: { value: string; label: string }[]; min?: number | string; max?: number | string; step?: number | "any"; minLength?: number; maxLength?: number; placeholder?: string; hint?: string; wide?: boolean };
export type FormValues = Record<string, string | number | boolean | null>;

/** One pop-up form for adding or correcting any simple record. Empty boxes are sent as null, so a value can be cleared. */
export function RecordForm({ title, fields, save, onClose, saveLabel = "Save", note }: { title: string; fields: FormField[]; save: (values: FormValues) => Promise<void>; onClose: () => void; saveLabel?: string; note?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const fd = new FormData(e.currentTarget), values: FormValues = {};
    for (const f of fields) { const raw = String(fd.get(f.name) ?? "").trim(); values[f.name] = f.type === "checkbox" ? fd.get(f.name) !== null : raw === "" ? null : f.type === "number" ? Number(raw) : raw; }
    setBusy(true); setError("");
    try { await save(values); onClose(); } catch (x) { setError(x instanceof Error ? x.message : String(x)); setBusy(false); }
  }
  const text = (v: FormField["value"]) => (v === null || v === undefined || typeof v === "boolean" ? "" : String(v));
  return <Dialog title={title} onClose={onClose}><form className="space-y-4" onSubmit={(e) => void submit(e)}>
    <div className="form-grid">{fields.map((f) => f.type === "checkbox"
      ? <label key={f.name} className="check-row is-wide"><input type="checkbox" name={f.name} defaultChecked={!!f.value}/>{f.label}</label>
      : <label key={f.name} className={f.wide || f.type === "textarea" ? "field is-wide" : "field"}>{f.label}{f.type === "textarea" ? <textarea name={f.name} rows={3} required={f.required} minLength={f.minLength} maxLength={f.maxLength} placeholder={f.placeholder} defaultValue={text(f.value)}/>
        : f.type === "select" ? <select name={f.name} required={f.required} defaultValue={text(f.value)}>{!f.required && <option value="">Not set</option>}{f.required && !text(f.value) && <option value="">Choose</option>}{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        : <input type={f.type || "text"} name={f.name} required={f.required} min={f.min} max={f.max} step={f.step} minLength={f.minLength} maxLength={f.maxLength} placeholder={f.placeholder} defaultValue={text(f.value)}/>}{f.hint && <span className="hint">{f.hint}</span>}</label>)}</div>
    {note}{error && <p role="alert" className="alert is-error">{error}</p>}
    <div className="actions"><button className="btn is-primary" disabled={busy}>{busy ? "Saving…" : saveLabel}</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div></form></Dialog>;
}

export async function sendJson<T = Record<string, unknown>>(url: string, method: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Your change was not saved. Check the form and try again.");
  return d as T;
}
