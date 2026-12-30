"use client";

import { useCallback, useRef, useState } from "react";
import { Camera, Image as ImageIcon, X } from "lucide-react";
import { ComplaintCamera } from "@/components/ComplaintCamera";
import { shrinkPhoto } from "@/lib/images/shrink";

/** Collects photos as ready-to-send images. Large phone photos are made smaller, not refused. */
export function PhotoEvidencePicker({ photos, onChange, max = 5, order, sku, defect }: { photos: string[]; onChange: (photos: string[]) => void; max?: number; order?: string; sku?: string; defect?: string }) {
  const camera = useRef<HTMLInputElement>(null), gallery = useRef<HTMLInputElement>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const closeCamera = useCallback(() => setCameraOpen(false), []);
  async function add(files: File[]) {
    if (!files.length) return;
    setBusy(true); setError("");
    const next = [...photos]; let problem = files.length > max - photos.length ? `Only ${max} photos fit. The extra ones were left out.` : "";
    for (const file of files.slice(0, max - photos.length)) try { next.push(await shrinkPhoto(file)); } catch (e) { problem = e instanceof Error ? e.message : String(e); }
    onChange(next); setError(problem); setBusy(false);
  }
  const full = photos.length >= max;
  return <div className="photo-picker-simple">
    <ul>{photos.map((photo, i) => <li key={i}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={photo} alt={`Photo ${i + 1}`}/><button type="button" aria-label={`Remove photo ${i + 1}`} onClick={() => onChange(photos.filter((_, k) => k !== i))}><X size={15}/></button></li>)}
      {!full && <li><button type="button" className="photo-add" disabled={busy} onClick={() => setCameraOpen(true)}><Camera size={24}/><span>{busy ? "Adding…" : "Take photo"}</span></button></li>}
      {!full && <li><button type="button" className="photo-add" disabled={busy} onClick={() => gallery.current?.click()}><ImageIcon size={24}/><span>Choose photo</span></button></li>}</ul>
    <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void add([...(e.target.files || [])]); e.target.value = ""; }}/>
    <input ref={gallery} type="file" accept="image/*" multiple hidden onChange={(e) => { void add([...(e.target.files || [])]); e.target.value = ""; }}/>
    {error && <p role="alert" className="alert is-error">{error}</p>}
    {cameraOpen && <ComplaintCamera order={order} sku={sku} defect={defect} onClose={closeCamera} onCapture={(file) => { setCameraOpen(false); void add([file]); }} onDevicePicker={() => { setCameraOpen(false); camera.current?.click(); }}/>}
  </div>;
}
