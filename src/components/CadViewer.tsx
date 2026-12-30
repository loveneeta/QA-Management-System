"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Layers, Maximize2, Minus, Plus } from "lucide-react";
import { drawingFormat } from "@/lib/cad/files";
import type { DxfPreview } from "@/lib/cad/dxf";

export type CadPin = { key: string; x: number; y: number; label: string; title: string; tone?: "fail" | "draft" | "good" };
type Frame = { x: number; y: number; w: number; h: number };
type Picture = { kind: "dxf"; preview: DxfPreview } | { kind: "image"; src: string; width: number; height: number };

const errorText = (e: unknown) => (e instanceof Error ? e.message : "The drawing could not be opened.");

/** Pins are stored as a percentage of this frame, so they stay on the same spot at any zoom or screen size. */
function frameOf(picture: Picture): Frame | null {
  if (picture.kind === "image") return { x: 0, y: 0, w: picture.width, h: picture.height };
  const b = picture.preview.bounds;
  if (!b) return null;
  const size = Math.max(b.maxX - b.minX, b.maxY - b.minY, 0.001), pad = size * 0.04;
  return { x: b.minX - pad, y: -b.maxY - pad, w: b.maxX - b.minX + 2 * pad, h: b.maxY - b.minY + 2 * pad };
}

function measureImage(src: string): Promise<Picture> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ kind: "image", src, width: image.naturalWidth || 1, height: image.naturalHeight || 1 });
    image.onerror = () => reject(new Error("The drawing image could not be opened."));
    image.src = src;
  });
}

export function CadViewer({ url, fileName, mimeType, local, title, pins = [], onPin, onPinSelect, onLoaded }: {
  /** Address of a stored drawing. */
  url?: string; fileName?: string | null; mimeType?: string | null;
  /** A drawing that has not been uploaded yet. */
  local?: { preview?: DxfPreview; imageSrc?: string; pdfSrc?: string };
  title: string; pins?: CadPin[]; onPin?: (x: number, y: number) => void; onPinSelect?: (key: string) => void;
  onLoaded?: (preview: DxfPreview | null) => void;
}) {
  const format = local ? (local.preview ? "dxf" : local.imageSrc ? "image" : "pdf") : drawingFormat(fileName, mimeType);
  const [picture, setPicture] = useState<Picture | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<Frame | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [box, setBox] = useState({ w: 1, h: 1 });
  const stage = useRef<HTMLDivElement | null>(null);
  const svg = useRef<SVGSVGElement | null>(null);
  const drag = useRef<{ id: number; x: number; y: number; view: Frame; moved: boolean } | null>(null);
  const loaded = useRef(onLoaded);
  useEffect(() => { loaded.current = onLoaded; });

  const preview = local?.preview, imageSrc = local?.imageSrc;
  useEffect(() => {
    const controller = new AbortController();
    setError(""); setPicture(null); setView(null); setHidden(new Set());
    const open = async (): Promise<Picture | null> => {
      if (preview) return { kind: "dxf", preview };
      if (imageSrc) return measureImage(imageSrc);
      if (!url || format === "pdf") return null;
      if (format === "image") return measureImage(url);
      if (format !== "dxf") throw new Error("This file type cannot be shown on screen. Upload a DXF, PDF or image version.");
      const response = await fetch(`${url}?preview=dxf`, { signal: controller.signal, cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "The drawing could not be opened.");
      return { kind: "dxf", preview: data.preview };
    };
    open().then((next) => {
      if (controller.signal.aborted) return;
      if (next && !frameOf(next)) throw new Error("No 2D drawing was found in this file.");
      setPicture(next); loaded.current?.(next?.kind === "dxf" ? next.preview : null);
    }).catch((e) => { if (!controller.signal.aborted) setError(errorText(e)); });
    return () => controller.abort();
  }, [url, format, preview, imageSrc, attempt]);

  const frame = useMemo(() => (picture ? frameOf(picture) : null), [picture]);
  const shown = view || frame;

  const zoom = useCallback((factor: number, at?: { x: number; y: number }) => {
    if (!frame) return;
    setView((current) => {
      const v = current || frame, w = Math.min(frame.w * 1.5, Math.max(frame.w / 60, v.w * factor)), k = w / v.w;
      const cx = at?.x ?? v.x + v.w / 2, cy = at?.y ?? v.y + v.h / 2;
      return { x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k, w, h: v.h * k };
    });
  }, [frame]);
  const toDrawing = useCallback((clientX: number, clientY: number) => {
    const matrix = svg.current?.getScreenCTM();
    return matrix ? new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse()) : null;
  }, []);

  useEffect(() => {
    const element = stage.current;
    if (!element || !frame) return;
    const observer = new ResizeObserver(([entry]) => setBox({ w: entry.contentRect.width || 1, h: entry.contentRect.height || 1 }));
    observer.observe(element);
    // React attaches wheel listeners as passive, which would scroll the page while zooming.
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoom(event.deltaY > 0 ? 1.15 : 1 / 1.15, toDrawing(event.clientX, event.clientY) || undefined);
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => { observer.disconnect(); element.removeEventListener("wheel", wheel); };
  }, [frame, zoom, toDrawing]);

  // One path per layer keeps large drawings quick to draw.
  const layers = useMemo(() => {
    if (picture?.kind !== "dxf") return [];
    const paths = new Map<string, string[]>();
    for (const s of picture.preview.shapes) if (s.kind === "path") {
      const d = `M${s.points.map(([x, y]) => `${+x.toFixed(3)} ${+(-y).toFixed(3)}`).join("L")}${s.closed ? "Z" : ""}`;
      const list = paths.get(s.layer); if (list) list.push(d); else paths.set(s.layer, [d]);
    }
    return [...paths].map(([layer, d]) => ({ layer, d: d.join("") }));
  }, [picture]);

  if (format === "pdf") {
    const src = local?.pdfSrc || url;
    return <div className="cad-viewer"><iframe src={`${src}#view=FitH`} title={title} className="cad-pdf"/>
      {onPin && <p className="cad-note">A PDF cannot be marked. Upload the DXF or an image version to mark it.</p>}</div>;
  }
  if (error) return <div className="cad-viewer"><div className="cad-message" role="alert"><p>{error}</p>
    {url && <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>Try again</button>}</div></div>;
  if (!picture || !frame || !shown) return <div className="cad-viewer"><div className="cad-message" role="status">Opening drawing…</div></div>;

  const unit = 1 / Math.min(box.w / shown.w, box.h / shown.h); // drawing units per screen pixel
  return <div className="cad-viewer">
    <div ref={stage} className={onPin ? "cad-stage is-pinning" : "cad-stage"}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, view: shown, moved: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        if (!d.moved && Math.hypot(dx, dy) < 6) return;
        d.moved = true;
        setView({ ...d.view, x: d.view.x - dx * unit, y: d.view.y - dy * unit });
      }}
      onPointerUp={(e) => {
        const d = drag.current; drag.current = null;
        if (!d || d.moved) return;
        const pin = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-pin]");
        if (pin) { onPinSelect?.(pin.getAttribute("data-pin")!); return; }
        const p = onPin && toDrawing(e.clientX, e.clientY);
        if (!p || p.x < frame.x || p.y < frame.y || p.x > frame.x + frame.w || p.y > frame.y + frame.h) return;
        onPin!(+(((p.x - frame.x) / frame.w) * 100).toFixed(2), +(((p.y - frame.y) / frame.h) * 100).toFixed(2));
      }}
      onPointerCancel={() => { drag.current = null; }}>
      <svg ref={svg} role="img" aria-label={`${title}${pins.length ? `, ${pins.length} marks` : ""}`} viewBox={`${shown.x} ${shown.y} ${shown.w} ${shown.h}`}>
        {picture.kind === "image" && <image href={picture.src} width={picture.width} height={picture.height}/>}
        {layers.filter((l) => !hidden.has(l.layer)).map((l) => <path key={l.layer} d={l.d} fill="none" stroke="currentColor" strokeWidth={1.25} vectorEffect="non-scaling-stroke"/>)}
        {picture.kind === "dxf" && picture.preview.shapes.map((s, i) => s.kind === "text" && !hidden.has(s.layer) && s.height / unit > 3 &&
          <text key={i} transform={`translate(${s.x} ${-s.y}) rotate(${-s.angle})`} fontSize={s.height * 1.3} className="cad-text">{s.text}</text>)}
        {pins.map((p) => <g key={p.key} data-pin={p.key} className={`cad-pin is-${p.tone || "fail"}`} transform={`translate(${frame.x + (p.x / 100) * frame.w} ${frame.y + (p.y / 100) * frame.h}) scale(${unit})`}>
          <title>{p.title}</title><circle r={16} className="cad-pin-hit"/><circle r={11}/><text textAnchor="middle" dy="4" fontSize={11}>{p.label}</text></g>)}
      </svg>
    </div>
    <div className="cad-tools" role="group" aria-label="Drawing controls">
      <button type="button" aria-label="Zoom in" onClick={() => zoom(1 / 1.4)}><Plus size={16}/></button>
      <button type="button" aria-label="Zoom out" onClick={() => zoom(1.4)}><Minus size={16}/></button>
      <button type="button" aria-label="Fit drawing to view" onClick={() => setView(null)}><Maximize2 size={16}/></button>
      {picture.kind === "dxf" && picture.preview.layers.length > 1 && <details className="cad-layers"><summary aria-label="Choose layers"><Layers size={16}/></summary>
        <div>{picture.preview.layers.map((layer) => <label key={layer}><input type="checkbox" checked={!hidden.has(layer)}
          onChange={() => setHidden((current) => { const next = new Set(current); if (!next.delete(layer)) next.add(layer); return next; })}/>{layer}</label>)}</div></details>}
    </div>
    {onPin && <p className="cad-note">Tap the drawing to mark a spot. Drag to move around.</p>}
    {picture.kind === "dxf" && picture.preview.warnings.map((w) => <p key={w} className="cad-note">{w}</p>)}
  </div>;
}
