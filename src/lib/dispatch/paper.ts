import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import QRCode from "qrcode";

const ink = rgb(.11, .11, .11), soft = rgb(.42, .42, .42), line = rgb(.85, .85, .85);
/** The built-in fonts cannot draw every script, so characters they lack are replaced instead of stopping the page. */
const safe = (font: PDFFont, s: string) => [...s.replace(/[\r\n\t]+/g, " ")].map((c) => { try { font.encodeText(c); return c; } catch { return "?"; } }).join("");
function wrap(font: PDFFont, raw: string, size: number, max: number): string[] {
  const out: string[] = []; let row = "";
  for (let word of safe(font, raw).split(" ")) {
    while (font.widthOfTextAtSize(word, size) > max && word.length > 1) { let n = word.length - 1; while (n > 1 && font.widthOfTextAtSize(word.slice(0, n), size) > max) n--; if (row) { out.push(row); row = ""; } out.push(word.slice(0, n)); word = word.slice(n); }
    const next = row ? `${row} ${word}` : word; if (row && font.widthOfTextAtSize(next, size) > max) { out.push(row); row = word; } else row = next;
  }
  if (row) out.push(row); return out;
}
export type Company = { name: string; address: string | null; phone: string | null; email: string | null };
export type Carton = { cartons: number; perCarton: number; grossKg?: number | null; size?: string | null };
export type ShipmentPaper = { kind: "delivery" | "packing"; number: string; date: string; company: Company; logo: Buffer | null; to: { name: string | null; address: string | null; phone: string | null }; order: string; customerNotes: string | null; carrier: string | null; waybill: string | null; vehicle: string | null; driver: string | null;
  item: { name: string; sku: string; batch: string | null; quantity: number; clearance: string }; cartons: Carton[] };

export async function shipmentPdf(p: ShipmentPaper): Promise<Uint8Array> {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold), title = p.kind === "delivery" ? "Delivery note" : "Packing list";
  doc.setTitle(`${title} ${p.number}`); doc.setAuthor(p.company.name);
  let page = doc.addPage([595.28, 841.89]), y = 800; const M = 42, W = 595.28 - 2 * M;
  const put = (s: string, x: number, at: number, size = 10, f = font, color = ink) => page.drawText(safe(f, s), { x, y: at, size, font: f, color });
  const right = (s: string, x: number, at: number, size = 10, f = font, color = ink) => put(s, x - f.widthOfTextAtSize(safe(f, s), size), at, size, f, color);
  const rule = (at: number) => page.drawLine({ start: { x: M, y: at }, end: { x: M + W, y: at }, thickness: .7, color: line });
  const block = (label: string, rows: (string | null)[], x: number, at: number, max: number) => { put(label, x, at, 9, font, soft); let b = at - 15; rows.filter((r): r is string => !!r).forEach((r, n) => { for (const l of wrap(n ? font : bold, r, 10, max)) { put(l, x, b, 10, n ? font : bold); b -= 14; } }); return b; };
  if (p.logo) { const image = await doc.embedPng(p.logo).catch(() => null); if (image) { const s = image.scaleToFit(120, 46); page.drawImage(image, { x: M, y: y - s.height + 10, width: s.width, height: s.height }); } }
  right(title, M + W, y - 8, 20, bold); right(p.number, M + W, y - 28, 11); y -= 66; rule(y); y -= 22;
  const a = block("From", [p.company.name, p.company.address, p.company.phone, p.company.email], M, y, W / 2 - 20), b = block("To", [p.to.name || "No customer on this order", p.to.address, p.to.phone], M + W / 2, y, W / 2);
  y = Math.min(a, b) - 14; rule(y); y -= 20;
  const facts: [string, string | null][] = [["Order", p.order], ["Date", p.date], ["Carrier", p.carrier], ["Waybill", p.waybill], ["Vehicle", p.vehicle], ["Driver", p.driver]];
  facts.filter(([, v]) => v).forEach(([k, v], n) => { const x = M + (n % 3) * (W / 3), at = y - Math.floor(n / 3) * 32; put(k, x, at, 9, font, soft); put(wrap(bold, v!, 10.5, W / 3 - 10)[0], x, at - 14, 10.5, bold); });
  y -= Math.ceil(facts.filter(([, v]) => v).length / 3) * 32 + 14;
  const heads: [string, number, boolean][] = p.kind === "delivery" ? [["Product", M, false], ["SKU", M + 250, false], ["Batch", M + 350, false], ["Pieces", M + W, true]] : [["Cartons", M + 50, true], ["Pieces in each", M + 140, true], ["Pieces", M + 215, true], ["Weight each (kg)", M + 320, true], ["Total (kg)", M + 400, true], ["Carton size", M + 415, false]];
  const header = () => { page.drawRectangle({ x: M, y: y - 7, width: W, height: 22, color: rgb(.95, .95, .95) }); for (const [t, x, r] of heads) (r ? right : put)(t, r && x === M + W ? x - 6 : x + (r ? 0 : 6), y, 9, bold); y -= 26; };
  if (p.kind === "packing") { put(`${p.item.name}, ${p.item.sku}${p.item.batch ? `, ${p.item.batch}` : ""}`, M, y, 11, bold); y -= 24; }
  header();
  if (p.kind === "delivery") { const rows = wrap(font, p.item.name, 10.5, 236); rows.forEach((r, n) => put(r, M + 6, y - n * 14, 10.5)); put(wrap(font, p.item.sku, 10, 94)[0], M + 256, y, 10); put(wrap(font, p.item.batch || "", 10, 80)[0] || "", M + 356, y, 10); right(p.item.quantity.toLocaleString("en-IN"), M + W - 6, y, 10.5, bold); y -= rows.length * 14 + 8; rule(y + 6); }
  else for (const k of p.cartons.length ? p.cartons : [{ cartons: 0, perCarton: 0 } as Carton]) {
    if (y < 150) { page = doc.addPage([595.28, 841.89]); y = 790; header(); }
    if (!k.cartons) { put("Carton details have not been entered for this shipment.", M + 6, y, 10, font, soft); y -= 20; continue; }
    [String(k.cartons), String(k.perCarton), (k.cartons * k.perCarton).toLocaleString("en-IN"), k.grossKg ? String(k.grossKg) : "", k.grossKg ? (k.grossKg * k.cartons).toFixed(1) : ""].forEach((t, n) => right(t, heads[n][1], y, 10)); put(wrap(font, k.size || "", 9.5, 92)[0] || "", M + 421, y, 9.5); rule(y - 7); y -= 22;
  }
  const boxes = p.cartons.reduce((n, k) => n + k.cartons, 0), kg = p.cartons.every((k) => k.grossKg) ? p.cartons.reduce((n, k) => n + k.cartons * (k.grossKg || 0), 0) : 0;
  if (y < 280) { page = doc.addPage([595.28, 841.89]); y = 790; }
  y -= 12; put(`Total: ${p.item.quantity.toLocaleString("en-IN")} pieces${boxes ? ` in ${boxes.toLocaleString("en-IN")} cartons` : ""}${kg ? `, ${kg.toFixed(1)} kg` : ""}`, M, y, 11.5, bold); y -= 20; put(`Quality clearance ${p.item.clearance}`, M, y, 9.5, font, soft); y -= 22;
  if (p.customerNotes) { put("Notes", M, y, 9, font, soft); y -= 14; for (const l of wrap(font, p.customerNotes, 10, W).slice(0, 8)) { put(l, M, y, 10); y -= 14; } }
  for (const [n, who] of (p.kind === "delivery" ? ["Sent by", "Driver", "Received in good condition"] : ["Packed by", "Checked by", "Loaded by"]).entries()) { const x = M + n * (W / 3); page.drawLine({ start: { x, y: 84 }, end: { x: x + W / 3 - 18, y: 84 }, thickness: .7, color: soft }); put(`${who}, name and date`, x, 70, 8.5, font, soft); }
  return doc.save();
}

export type Label = { url: string; product: string; sku: string; order: string; batch: string | null; quantity: number; due: string | null };
/** Two by four labels on A4, sized for common 99 x 68 mm sticker sheets. */
export async function labelsPdf(company: string, labels: Label[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold), mm = 2.834645; doc.setTitle("Lot labels");
  let page: PDFPage | null = null;
  for (const [n, l] of labels.entries()) {
    if (n % 8 === 0) page = doc.addPage([210 * mm, 297 * mm]);
    const w = 99 * mm, h = 67.5 * mm, x = 6 * mm + (n % 2) * w, y = 297 * mm - 13.5 * mm - (Math.floor((n % 8) / 2) + 1) * h, put = (s: string, at: number, size: number, f = font, color = ink) => page!.drawText(safe(f, s), { x: x + 5 * mm, y: y + at, size, font: f, color });
    const qr = await doc.embedPng(await QRCode.toBuffer(l.url, { width: 420, margin: 0, errorCorrectionLevel: "M" }));
    page!.drawImage(qr, { x: x + w - 36 * mm, y: y + 18 * mm, width: 31 * mm, height: 31 * mm });
    put(company, h - 9 * mm, 8.5, font, soft); wrap(bold, l.product, 13, w - 46 * mm).slice(0, 2).forEach((r, i) => put(r, h - 17 * mm - i * 15, 13, bold)); put(l.sku, h - 28 * mm, 9.5, font, soft);
    put(l.batch || l.order, 22 * mm, 17, bold); put(l.batch ? l.order : "", 16 * mm, 10); put(`${l.quantity.toLocaleString("en-IN")} pieces${l.due ? `, due ${l.due}` : ""}`, 9 * mm, 10); page!.drawText("Scan for the next check", { x: x + w - 36 * mm, y: y + 13 * mm, size: 7.5, font, color: soft });
  }
  if (!labels.length) doc.addPage(); return doc.save();
}
