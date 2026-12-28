"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { CheckCircle2 } from "lucide-react";
import { Dialog } from "@/components/Dialog";
import { OrderProductPicker, type OrderProduct } from "@/components/OrderProductPicker";
import { PhotoEvidencePicker } from "@/components/PhotoEvidencePicker";
import { complaintReference } from "@/lib/complaints/status";
import { STANDARD_DEFECTS } from "@/lib/quality/defect-catalog";

const examples = (code: string) => STANDARD_DEFECTS.find((d) => d.code === code)?.examples;

/** Report a problem: a photo, the product, what is wrong. The title is written from those, so nobody has to invent one. */
export function ComplaintForm({ types, prefill, onClose, onSent }: { types: { code: string; label: string }[]; prefill: OrderProduct | null; onClose: () => void; onSent: () => void }) {
  const [photos, setPhotos] = useState<string[]>([]);
  const [item, setItem] = useState<OrderProduct | null>(prefill);
  const [type, setType] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tried, setTried] = useState(false);
  const [sent, setSent] = useState("");
  const label = types.find((t) => t.code === type)?.label || "";
  const missing = [!photos.length && "a photo", !item && "the product", !type && "what kind of problem it is", text.trim().length < 3 && "a short description"].filter(Boolean) as string[];

  const problem = error || (tried && missing.length ? `Add ${missing.join(", ").replace(/, ([^,]*)$/, " and $1")}.` : "");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (missing.length) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/complaints", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: `${label}: ${item!.product || item!.sku}`.slice(0, 200), description: text.trim(), order: item!.order, sku: item!.sku, defectCode: type, photos }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Your report was not sent. Try again.");
      setSent(data.complaint.id); onSent();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  const close = () => { if (sent || (!photos.length && !text.trim()) || window.confirm("Discard this report?")) onClose(); };

  if (sent) return <Dialog title="Report sent" onClose={onClose}><div className="sent-note"><CheckCircle2 size={34} aria-hidden="true"/><p>Your reference is <strong>{complaintReference(sent)}</strong>.</p><p className="hint">A QA manager will review it. You will get an update here when it moves.</p>
    <div className="actions"><Link className="btn is-primary" href={`/complaints/${sent}`}>Follow this report</Link><button type="button" className="btn" onClick={onClose}>Done</button></div></div></Dialog>;
  return <Dialog title="Report a problem" onClose={close} wide><form className="report-form" onSubmit={(e) => void submit(e)}>
    <section><h3>1. Show it</h3><PhotoEvidencePicker photos={photos} onChange={setPhotos} order={item?.order} sku={item?.sku} defect={label}/></section>
    <section><h3>2. Which product?</h3><OrderProductPicker value={item} onChange={setItem} required/></section>
    <fieldset><legend>3. What is wrong?</legend><div className="type-grid">{types.map((t) => <label key={t.code} className={type === t.code ? "is-on" : undefined}><input type="radio" name="type" className="sr-only" value={t.code} checked={type === t.code} onChange={() => setType(t.code)}/><strong>{t.label.replace(/ defects$/i, "")}</strong><small>{examples(t.code)}</small></label>)}</div></fieldset>
    <label className="field">4. Describe it<textarea rows={3} maxLength={5000} value={text} placeholder="Where is it, how big, how many pieces?" onChange={(e) => setText(e.target.value)}/></label>
    <div className="form-foot">{problem && <p role="alert" className="alert is-error">{problem}</p>}<div className="actions"><button className="btn is-primary" disabled={busy}>{busy ? "Sending…" : "Send report"}</button><button type="button" className="btn" onClick={close}>Cancel</button></div></div>
  </form></Dialog>;
}
