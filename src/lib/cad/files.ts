/** Which drawing files can be shown on screen, decided from the content rather than the name alone. */
export type DrawingFormat = "dxf" | "pdf" | "image";
export const MAX_DRAWING_BYTES = 15 * 1024 * 1024;
export const DRAWING_ACCEPT = ".dxf,.pdf,.png,.jpg,.jpeg,.webp";
const MIME: Record<string, string> = { dxf: "application/dxf", pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };

export function drawingFormat(fileName: string | null | undefined, mimeType?: string | null): DrawingFormat | null {
  const ext = /\.([a-z0-9]+)$/i.exec(fileName || "")?.[1]?.toLowerCase() || "";
  if (ext === "dxf" || mimeType === "application/dxf" || mimeType === "image/vnd.dxf") return "dxf";
  if (ext === "pdf" || mimeType === "application/pdf") return "pdf";
  if (["png", "jpg", "jpeg", "webp"].includes(ext) || /^image\/(png|jpeg|webp)$/.test(mimeType || "")) return "image";
  return null;
}

/** Returns the true MIME type, or throws a message a person can act on. */
export function checkDrawingFile(fileName: string, bytes: Uint8Array): string {
  const ext = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase() || "";
  const head = Array.from(bytes.subarray(0, 12), (b) => String.fromCharCode(b)).join("");
  if (ext === "dwg" || /^AC10\d\d/.test(head)) throw new Error("DWG files cannot be shown here. In your CAD program choose Save As, then DXF or PDF.");
  if (!MIME[ext]) throw new Error("Choose a DXF, PDF, PNG, JPG or WebP file.");
  if (!bytes.length) throw new Error("This file is empty.");
  if (bytes.length > MAX_DRAWING_BYTES) throw new Error("Drawings can be up to 15 MB.");
  const matches = ext === "dxf" ? true : ext === "pdf" ? head.startsWith("%PDF") : ext === "png" ? head.startsWith("\u0089PNG")
    : ext === "webp" ? head.startsWith("RIFF") && head.slice(8) === "WEBP" : bytes[0] === 0xff && bytes[1] === 0xd8;
  if (!matches) throw new Error(`This file is not a real ${ext.toUpperCase()}. Export it again and retry.`);
  return MIME[ext];
}
