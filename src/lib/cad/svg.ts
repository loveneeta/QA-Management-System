import type { DxfPreview } from "@/lib/cad/dxf";

export type SvgPin = { x: number; y: number; label: string };
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const pin = (x: number, y: number, r: number, label: string) => `<g transform="translate(${x} ${y})"><circle r="${r}" fill="#ab2a1c" stroke="#fff" stroke-width="${r / 6}"/><text text-anchor="middle" dy="${r * 0.36}" font-size="${r}" font-weight="700" font-family="Helvetica,Arial,sans-serif" fill="#fff">${escape(label)}</text></g>`;

/** Still picture of a drawing, for thumbnails and PDF reports. The frame matches CadViewer, so pins land on the same spot. */
export function dxfToSvg(preview: DxfPreview, width: number, height: number, pins: SvgPin[] = []): string | null {
  const b = preview.bounds;
  if (!b || !preview.shapes.length) return null;
  const size = Math.max(b.maxX - b.minX, b.maxY - b.minY, 0.001), pad = size * 0.04;
  const x = b.minX - pad, y = -b.maxY - pad, w = b.maxX - b.minX + 2 * pad, h = b.maxY - b.minY + 2 * pad;
  const unit = 1 / Math.min(width / w, height / h), n = (v: number) => +v.toFixed(3);
  const paths = preview.shapes.flatMap((s) => (s.kind === "path" ? [`M${s.points.map(([px, py]) => `${n(px)} ${n(-py)}`).join("L")}${s.closed ? "Z" : ""}`] : [])).join("");
  const texts = preview.shapes.flatMap((s) => (s.kind === "text" && s.height / unit > 4 ? [`<text transform="translate(${n(s.x)} ${n(-s.y)}) rotate(${n(-s.angle)})" font-size="${n(s.height * 1.3)}" font-family="Helvetica,Arial,sans-serif" fill="#1f1f1f">${escape(s.text)}</text>`] : [])).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${n(x)} ${n(y)} ${n(w)} ${n(h)}"><rect x="${n(x - w)}" y="${n(y - h)}" width="${n(w * 3)}" height="${n(h * 3)}" fill="#fff"/><path d="${paths}" fill="none" stroke="#262626" stroke-width="${n(unit * 1.6)}"/>${texts}${pins.map((p) => pin(n(x + (p.x / 100) * w), n(y + (p.y / 100) * h), n(unit * 13), p.label)).join("")}</svg>`;
}

/** Pins drawn over a drawing that is itself an image. */
export const pinOverlay = (width: number, height: number, pins: SvgPin[]) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${pins.map((p) => pin((p.x / 100) * width, (p.y / 100) * height, Math.max(10, width / 45), p.label)).join("")}</svg>`;
