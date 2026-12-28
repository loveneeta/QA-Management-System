"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Download, FileUp, Upload } from "lucide-react";
import { CadViewer } from "@/components/CadViewer";
import { DxfReview } from "@/components/DxfReview";
import { ProductPhotoEditor } from "@/components/ProductPhotoEditor";
import { ProductDimensionPreview } from "@/components/ProductDimensionPreview";
import { DRAWING_ACCEPT, checkDrawingFile } from "@/lib/cad/files";
import { parseDxf, type DxfPreview } from "@/lib/cad/dxf";
import type { DrawingSpecifications } from "@/lib/cad/specifications";

type Product = { id: string; sku: string; name: string; length_mm: number | null; width_mm: number | null; height_mm: number | null; tolerance_mm: number | string | null };
type Drawing = { id: string; drawing_number: string; title: string; version: string; file_url: string; file_name: string | null; mime_type: string | null;
  file_size_bytes: number; sha256_checksum: string; is_current: boolean; created_at: string; metadata: { specifications?: DrawingSpecifications; dimensionReview?: unknown } | null };
type Picked = { name: string; base64: string; size: number; mime: string; preview?: DxfPreview; imageSrc?: string };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const nextVersion = (drawings: Drawing[]) => `v${Math.floor(Math.max(0, ...drawings.map((d) => Number(/\d+(\.\d+)?/.exec(d.version)?.[0] || 0)))) + 1}.0`;
const SPEC_LABELS: [keyof DrawingSpecifications, string, string][] = [["edgeProfile", "Edge profile", ""], ["thicknessMm", "Thickness", " mm"], ["bendRadiusMm", "Bend radius", " mm"], ["bendAngleDeg", "Bend angle", "°"]];

async function readFile(file: File): Promise<Picked> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = checkDrawingFile(file.name, bytes);
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error("The file could not be read."));
    reader.readAsDataURL(new Blob([bytes], { type: mime }));
  });
  const picked: Picked = { name: file.name, base64: dataUrl.split(",")[1], size: file.size, mime };
  if (mime === "application/dxf") {
    picked.preview = parseDxf(new TextDecoder().decode(bytes));
    if (!picked.preview.shapes.length) throw new Error("No 2D drawing was found in this DXF. Export a 2D view and try again.");
  } else if (mime.startsWith("image/")) picked.imageSrc = dataUrl;
  return picked;
}

function UploadForm({ product, drawings, onSaved, onCancel }: { product: Product; drawings: Drawing[]; onSaved: () => Promise<void>; onCancel: () => void }) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const choose = async (file?: File) => {
    if (!file) return;
    setError(""); setPicked(null); setBusy(true);
    try { setPicked(await readFile(file)); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!picked) return;
    const v = new FormData(event.currentTarget), number = (k: string) => (v.get(k) ? Number(v.get(k)) : undefined);
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/products/${product.id}/drawings`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        drawingNumber: v.get("drawingNumber"), title: v.get("title"), version: v.get("version"), fileName: picked.name, mimeType: picked.mime, fileBase64: picked.base64,
        specifications: { edgeProfile: String(v.get("edgeProfile") || "").trim() || undefined, thicknessMm: number("thicknessMm"), bendRadiusMm: number("bendRadiusMm"), bendAngleDeg: number("bendAngleDeg") } }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "The drawing was not saved.");
      await onSaved();
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const current = drawings.find((d) => d.is_current);
  return <form className="panel space-y-4" onSubmit={(e) => void submit(e)}>
    <h3 className="panel-title">New drawing version</h3>
    <label className={`drop-zone${over ? " is-over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); void choose(e.dataTransfer.files[0]); }}>
      <input type="file" accept={DRAWING_ACCEPT} className="sr-only" onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }}/>
      <FileUp size={22} aria-hidden="true"/>
      <strong>{picked ? picked.name : "Choose a drawing or drop it here"}</strong>
      <span>{busy && !picked ? "Reading file…" : picked ? `${(picked.size / 1024).toFixed(0)} KB. Choose another file to replace it.` : "DXF, PDF, PNG, JPG or WebP, up to 15 MB. Save DWG files as DXF first."}</span>
    </label>
    {error && <p role="alert" className="alert is-error">{error}</p>}
    {picked && (picked.preview || picked.imageSrc
      ? <CadViewer local={picked} title={`Preview of ${picked.name}`}/>
      : <p className="alert">PDF selected. It opens in the drawing viewer after saving.</p>)}
    <div className="form-grid">
      <label className="field">Drawing number<input name="drawingNumber" required minLength={2} maxLength={100} defaultValue={current?.drawing_number || `DWG-${product.sku}`}/></label>
      <label className="field">Version<input name="version" required maxLength={20} defaultValue={nextVersion(drawings)}/></label>
      <label className="field is-wide">Title<input name="title" required minLength={2} maxLength={255} defaultValue={current?.title || product.name}/></label>
    </div>
    <details><summary>Engineering details (optional)</summary><div className="form-grid mt-3">
      <label className="field">Edge profile<input name="edgeProfile" maxLength={120} placeholder="R15 fillet"/></label>
      <label className="field">Thickness (mm)<input name="thicknessMm" type="number" min="0.01" max="10000" step="any"/></label>
      <label className="field">Bend radius (mm)<input name="bendRadiusMm" type="number" min="0" max="10000" step="any"/></label>
      <label className="field">Bend angle (°)<input name="bendAngleDeg" type="number" min="0" max="360" step="any"/></label>
    </div></details>
    {current && <p className="alert is-warn">This replaces {current.version}. Order lines already cleared at inline must repeat it on the new version before midline.</p>}
    <div className="actions"><button className="btn is-primary" disabled={!picked || busy}><Upload size={16}/>{busy && picked ? "Saving…" : "Save version"}</button>
      <button type="button" className="btn" onClick={onCancel}>Cancel</button></div>
  </form>;
}

export function ProductDrawings({ product, canManage, onChanged }: { product: Product; canManage: boolean; onChanged: () => void }) {
  const [drawings, setDrawings] = useState<Drawing[] | null>(null);
  const [selected, setSelected] = useState("");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch(`/api/products/${product.id}/drawings`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Drawings could not be loaded.");
      setDrawings(data.drawings);
    } catch (e) { setError(message(e)); }
  }, [product.id]);
  useEffect(() => { void load(); }, [load]);

  if (error) return <div className="alert is-error" role="alert">{error} <button type="button" className="btn" onClick={() => void load()}>Try again</button></div>;
  if (!drawings) return <p role="status">Loading drawings…</p>;
  const drawing = drawings.find((d) => d.id === selected) || drawings.find((d) => d.is_current) || drawings[0];
  const older = drawing && drawings.slice(drawings.indexOf(drawing) + 1).find((d) => d.drawing_number === drawing.drawing_number);
  const specs = SPEC_LABELS.flatMap(([key, label, unit]) => { const v = drawing?.metadata?.specifications?.[key]; return v === undefined || v === null ? [] : [[label, `${v}${unit}`]]; });
  return <div className="space-y-4">
    {!uploading && <ProductPhotoEditor productId={product.id} name={product.name} canManage={canManage}/>}
    <div className="toolbar">
      {drawings.length > 1 ? <label className="field is-inline">Version<select value={drawing?.id} onChange={(e) => setSelected(e.target.value)}>
        {drawings.map((d) => <option key={d.id} value={d.id}>{d.version}{d.is_current ? " (current)" : ""}, {new Date(d.created_at).toLocaleDateString()}</option>)}</select></label>
        : drawing ? <p><strong>{drawing.drawing_number}</strong> {drawing.version}</p> : <span/>}
      {canManage && !uploading && <button type="button" className="btn is-primary" onClick={() => setUploading(true)}><Upload size={16}/>{drawing ? "Upload new version" : "Upload drawing"}</button>}
    </div>
    {uploading && <UploadForm product={product} drawings={drawings} onCancel={() => setUploading(false)}
      onSaved={async () => { setSelected(""); await load(); setUploading(false); onChanged(); }}/>}
    {!drawing && !uploading && <p className="alert is-warn">No drawing yet. Inspectors cannot compare pieces or pin defects until one is uploaded.</p>}
    {drawing && !uploading && <>
      <CadViewer key={drawing.id} url={`/api/products/${product.id}/drawings/${drawing.id}/view`} fileName={drawing.file_name} mimeType={drawing.mime_type} title={`${drawing.title}, ${drawing.version}`}/>
      <dl className="facts">
        <div><dt>Title</dt><dd>{drawing.title}</dd></div>
        <div><dt>File</dt><dd>{drawing.file_name} ({(drawing.file_size_bytes / 1024).toFixed(0)} KB)</dd></div>
        {specs.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        <div><dt>File fingerprint</dt><dd className="break-all">{drawing.sha256_checksum.slice(0, 16)}…</dd></div>
      </dl>
      <a className="btn" href={`/api/products/${product.id}/drawings/${drawing.id}/view`} download={drawing.file_name || undefined}><Download size={16}/>Download original</a>
      {/\.dxf$/i.test(drawing.file_name || "") && <DxfReview key={`review-${drawing.id}`} url={`/api/products/${product.id}/drawings/${drawing.id}/view`} previousReview={older?.metadata?.dimensionReview}
        catalog={{ length: product.length_mm, width: product.width_mm, height: product.height_mm, tolerance: product.tolerance_mm }}/>}
    </>}
    {!uploading && <ProductDimensionPreview sku={product.sku} length={product.length_mm} width={product.width_mm} height={product.height_mm} tolerance={product.tolerance_mm}/>}
  </div>;
}
