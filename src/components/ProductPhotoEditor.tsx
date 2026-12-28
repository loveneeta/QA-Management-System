"use client";

import { useState } from "react";
import { Camera } from "lucide-react";
import { shrinkPhoto } from "@/lib/images/shrink";
import { ProductPhoto, productPhotoChanged } from "@/components/ProductPhoto";

export async function saveProductPicture(productId: string, body: { photo: string } | { evidenceId: string }) {
  const response = await fetch(`/api/products/${productId}/photo`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "The picture was not saved.");
  productPhotoChanged(productId);
}

export function ProductPhotoEditor({ productId, name, canManage }: { productId: string; name: string; canManage: boolean }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ bad: boolean; text: string } | null>(null);
  async function choose(file?: File) {
    if (!file) return;
    setBusy(true); setMessage(null);
    try { await saveProductPicture(productId, { photo: await shrinkPhoto(file) }); setMessage({ bad: false, text: "Picture saved. It now shows on lists, inspections and reports." }); }
    catch (e) { setMessage({ bad: true, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); }
  }
  return <div className="photo-editor"><ProductPhoto productId={productId} name={name} size="lg"/>
    {canManage && <div><label className="btn"><Camera size={16}/>{busy ? "Saving…" : "Change picture"}<input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }}/></label>
      <p className="hint">Until you add a photo, the drawing is shown.</p></div>}
    {message && <p role={message.bad ? "alert" : "status"} className={`alert ${message.bad ? "is-error" : "is-ok"}`}>{message.text}</p>}</div>;
}
