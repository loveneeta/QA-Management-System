"use client";

import { useRef, useState } from "react";
import { ImagePlus } from "lucide-react";

/** Only a logo saved in this app is shown, never a picture from another site. */
export const ownLogo = (url?: string | null) => (url?.startsWith("/api/company/logo") ? url : null);

async function readFile(file: File): Promise<string> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 3 * 1024 * 1024) throw new Error("Choose a PNG, JPG or WebP picture up to 3 MB.");
  return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(new Error("This picture could not be read.")); r.readAsDataURL(file); });
}

export function CompanyLogoPanel({ name, url, canEdit, onSaved }: { name: string; url: string | null; canEdit: boolean; onSaved: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const logo = ownLogo(url);
  async function save(picked?: File) {
    if (!picked) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/company/logo", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image: await readFile(picked) }) });
      const body = await response.json(); if (!response.ok) throw new Error(body.error || "The logo was not saved.");
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return <section className="panel logo-panel" aria-labelledby="logo-title">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <div className="logo-frame">{logo ? <img src={logo} alt={`${name} logo`}/> : <span className="hint">No logo yet</span>}</div>
    <div><h2 id="logo-title" className="panel-title">Company logo</h2><p className="hint">Shown at the top of every page and on inspection reports.</p>
      {canEdit && <><button type="button" className="btn mt-3" disabled={busy} onClick={() => file.current?.click()}><ImagePlus size={16}/>{busy ? "Saving…" : logo ? "Change logo" : "Add logo"}</button>
        <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={(e) => { void save(e.target.files?.[0]); e.target.value = ""; }}/></>}
      {error && <p role="alert" className="alert is-error mt-3">{error}</p>}</div></section>;
}
