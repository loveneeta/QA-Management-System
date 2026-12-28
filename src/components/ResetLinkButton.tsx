"use client";
import { useState } from "react";
import { Dialog } from "@/components/Dialog";

/** Makes a one-hour link for a member who forgot their password. */
export function ResetLinkButton({ id, name }: { id: string; name: string }) {
  const [url, setUrl] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false), [copied, setCopied] = useState(false);
  async function make() {
    setBusy(true); setError(""); setCopied(false);
    try { const r = await fetch(`/api/users/${id}/reset-link`, { method: "POST" }), d = await r.json(); if (!r.ok) throw new Error(d.error); setUrl(d.url); }
    catch (e) { setError(e instanceof Error && e.message ? e.message : "This did not work. Try again."); } finally { setBusy(false); }
  }
  return <><button type="button" className="btn" disabled={busy} onClick={() => void make()}>Reset link</button>
    {(url || error) && <Dialog title={`Password link for ${name}`} onClose={() => { setUrl(""); setError(""); }}>{error ? <p role="alert" className="alert is-error">{error}</p> : <div className="space-y-4"><p>Give this link only to {name}. It works once, for one hour, and lets them choose their own password.</p>
      <label className="field">Link<input readOnly value={url} onFocus={(e) => e.currentTarget.select()}/></label><button type="button" className="btn is-primary" onClick={() => void navigator.clipboard?.writeText(url).then(() => setCopied(true))}>{copied ? "Copied" : "Copy link"}</button></div>}</Dialog>}</>;
}
