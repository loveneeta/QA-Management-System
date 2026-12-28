import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import sharp from "sharp";
import type { InspectionReport } from "@/lib/qc/inspection-report";

const W = 595.28, H = 841.89, M = 36, INNER = W - 2 * M, FOOT = 48;
const hex = (v: string): RGB => rgb(parseInt(v.slice(1, 3), 16) / 255, parseInt(v.slice(3, 5), 16) / 255, parseInt(v.slice(5, 7), 16) / 255);
const C = { ink: hex("#222222"), muted: hex("#636363"), line: hex("#e4e4e4"), soft: hex("#f6f6f6"), accent: hex("#1f1f1f"), white: rgb(1, 1, 1),
  ok: hex("#17673f"), okSoft: hex("#e3f3ea"), warn: hex("#855108"), warnSoft: hex("#fdf1dc"), bad: hex("#ab2a1c"), badSoft: hex("#fcebe8") };
const TONE = { ok: [C.ok, C.okSoft], warn: [C.warn, C.warnSoft], bad: [C.bad, C.badSoft] } as const;
/** Above this, a column per piece no longer fits a page, so results are summarised by check. */
const MAX_PIECES = 24;
export const MAX_REPORT_PHOTOS = 24;
export type ReportImages = { logo?: Buffer | null; product: Buffer | null; drawing: Buffer | null; photos: Map<string, Buffer> };

export async function inspectionReportPdf(r: InspectionReport, images: ReportImages): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle(`${r.stageName} report ${r.number}`); doc.setAuthor(r.company.name); doc.setSubject(`${r.product.name}, order ${r.order.number}`);
  let page: PDFPage = doc.addPage([W, H]), y = H - M;

  const fits = (font: PDFFont, s: string) => { try { font.encodeText(s); return true; } catch { return false; } };
  const clean = (s: string) => s.replace(/[\r\n\t]+/g, " ").replace(/[\u200b-\u200f\ufeff]/g, "");
  const widthOf = (s: string, size: number, font: PDFFont) => (fits(font, s) ? font.widthOfTextAtSize(s, size) : [...s].length * size * 0.62);
  type Style = { size?: number; font?: PDFFont; color?: RGB; max?: number };
  /** The built-in PDF fonts have no Hindi or other scripts, so such text is drawn as a sharp picture instead of question marks. */
  async function text(raw: string, x: number, top: number, { size = 9.5, font = regular, color = C.ink, max = INNER }: Style = {}) {
    const s = clean(raw); if (!s) return;
    if (fits(font, s)) { page.drawText(s, { x, y: top - size, size, font, color }); return; }
    const css = `rgb(${Math.round(color.red * 255)},${Math.round(color.green * 255)},${Math.round(color.blue * 255)})`, k = 4;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(max * k)}" height="${Math.ceil(size * 1.7 * k)}"><text x="0" y="${size * 1.2 * k}" font-family="Helvetica,Arial,Noto Sans,sans-serif" font-weight="${font === bold ? 700 : 400}" font-size="${size * k}" fill="${css}">${s.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</text></svg>`;
    const image = await doc.embedPng(await sharp(Buffer.from(svg)).png().toBuffer());
    page.drawImage(image, { x, y: top - size * 1.5, width: max, height: size * 1.7 });
  }
  function wrap(raw: string, size: number, font: PDFFont, max: number): string[] {
    const lines: string[] = []; let line = "";
    for (let word of clean(raw).split(" ")) {
      while (widthOf(word, size, font) > max) { let n = word.length - 1; while (n > 1 && widthOf(word.slice(0, n), size, font) > max) n--; if (line) { lines.push(line); line = ""; } lines.push(word.slice(0, n)); word = word.slice(n); }
      const next = line ? `${line} ${word}` : word;
      if (line && widthOf(next, size, font) > max) { lines.push(line); line = word; } else line = next;
    }
    if (line) lines.push(line); return lines;
  }
  async function paragraph(raw: string, x: number, top: number, style: Style = {}): Promise<number> {
    const { size = 9.5, font = regular, max = INNER } = style; let at = top;
    for (const line of wrap(raw, size, font, max)) { await text(line, x, at, { ...style, max }); at -= size * 1.4; }
    return at;
  }
  const newPage = () => { page = doc.addPage([W, H]); y = H - M; };
  const room = (height: number) => { if (y - height < FOOT) newPage(); };
  async function heading(title: string, keep = 60) { room(keep + 24); y -= 12; await text(title, M, y, { size: 12.5, font: bold, color: C.accent }); y -= 22; }
  const box = (x: number, top: number, w: number, h: number, color: RGB, border?: RGB) => page.drawRectangle({ x, y: top - h, width: w, height: h, color, ...(border ? { borderColor: border, borderWidth: 0.7 } : {}) });
  async function embed(buffer: Buffer | null | undefined, side: number): Promise<PDFImage | null> {
    if (!buffer) return null;
    try { return await doc.embedJpg(await sharp(buffer).rotate().flatten({ background: "#fff" }).resize({ width: side, height: side, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer()); } catch { return null; }
  }
  function picture(image: PDFImage | null, x: number, top: number, w: number, h: number) {
    box(x, top, w, h, C.white, C.line); if (!image) return;
    const s = image.scaleToFit(w - 6, h - 6); page.drawImage(image, { x: x + (w - s.width) / 2, y: top - h + (h - s.height) / 2, width: s.width, height: s.height });
  }
  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: process.env.REPORT_TIME_ZONE || "Asia/Kolkata" }) : "Not recorded");

  // Heading
  const logo = images.logo ? await doc.embedPng(images.logo).catch(() => null) : null;
  if (logo) { const s = logo.scaleToFit(110, 40); page.drawImage(logo, { x: M, y: y - s.height, width: s.width, height: s.height }); y -= s.height + 8; }
  await text(r.company.name, M, y, { size: 11, font: bold, color: C.accent, max: 330 });
  const no = r.number; page.drawText(no, { x: W - M - bold.widthOfTextAtSize(no, 11), y: y - 11, size: 11, font: bold, color: C.ink });
  y -= 18; await text(`${r.stageName} report${r.reinspection ? ", reinspection after repair" : ""}`, M, y, { size: 20, font: bold }); y -= 32;

  // Picture beside the facts
  const top = y, side = 168; picture(await embed(images.product, 700), M, top, side, side);
  if (!images.product) await text("No picture yet", M + 52, top - 78, { size: 9, color: C.muted, max: 90 });
  let fy = await paragraph(r.product.name, M + side + 18, top, { size: 15, font: bold, max: INNER - side - 18 }); fy -= 6;
  const facts: [string, string | null][] = [["SKU", r.product.sku], ["Order", `${r.order.number}, ${r.order.quantity} pieces`], ["Customer", r.order.customer], ["Batch", r.order.batch], ["Size", r.product.size],
    ["Material", [r.product.material, r.product.finish].filter(Boolean).join(", ") || null], ["Drawing", r.drawing ? `${r.drawing.number} ${r.drawing.version}` : "None"], ["Produced", r.order.progress === null ? null : `${r.order.progress}% at the time of the check`],
    ["Lot check", r.sample && `Sample of ${r.totals.inspected} for a lot of ${r.sample.lotSize}, ${r.sample.level.toLowerCase()} limits. Critical ${r.sample.found.critical} (0 allowed), major ${r.sample.found.major} (${r.sample.limits.major}), minor ${r.sample.found.minor} (${r.sample.limits.minor}).`], ["Inspector", r.inspector], ["Place", r.place], ["Submitted", date(r.submittedAt)]];
  for (const [label, value] of facts) if (value) { await text(label, M + side + 18, fy, { color: C.muted, max: 60 }); fy = Math.min(fy - 14, await paragraph(value, M + side + 80, fy, { max: INNER - side - 80 })); }
  y = Math.min(top - side, fy) - 14;

  // Verdict and totals
  const [strong, soft] = TONE[r.verdict.tone]; box(M, y, INNER, 44, soft); page.drawRectangle({ x: M, y: y - 44, width: 5, height: 44, color: strong });
  await text(r.verdict.label, M + 18, y - 7, { size: 14, font: bold, color: strong }); await text(r.verdict.text, M + 18, y - 26, { size: 9.5, max: INNER - 30 }); y -= 56;
  const cell = (INNER - 24) / 4;
  for (const [n, [label, value, color]] of ([["Pieces checked", r.totals.inspected, C.ink], ["Good", r.totals.accepted, C.ok], ["To repair", r.totals.rework, C.warn], ["Scrap", r.totals.rejected, C.bad]] as const).entries()) {
    const x = M + n * (cell + 8); box(x, y, cell, 46, C.soft); await text(String(value), x + 12, y - 7, { size: 17, font: bold, color }); await text(label, x + 12, y - 29, { size: 9, color: C.muted, max: cell - 14 });
  }
  y -= 54;

  // Results
  await heading("Checks", 80);
  const pieces = r.totals.inspected, perTable = 8;
  if (!r.checks.length) { await text("No checks were recorded.", M, y, { color: C.muted }); y -= 18; }
  else if (pieces > MAX_PIECES) {
    await text("Check", M + 6, y, { size: 8.5, font: bold, color: C.muted }); await text("Passed", M + 300, y, { size: 8.5, font: bold, color: C.muted }); await text("Failed", M + 360, y, { size: 8.5, font: bold, color: C.muted }); await text("Failed pieces", M + 420, y, { size: 8.5, font: bold, color: C.muted }); y -= 16;
    for (const c of r.checks) {
      const name = wrap(c.name, 9, regular, 280), bad = c.cells.filter((x) => x.result === "fail").map((x) => x.piece).join(", "), badLines = bad ? wrap(bad, 9, regular, 100) : [], h = Math.max(name.length, badLines.length, 1) * 12.6 + 7; room(h);
      page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: C.line });
      await paragraph(c.name, M + 6, y - 4, { size: 9, max: 280 }); await text(String(c.cells.filter((x) => x.result === "pass").length), M + 300, y - 4, { size: 9 }); await text(String(c.failed), M + 360, y - 4, { size: 9, color: c.failed ? C.bad : C.ink, font: c.failed ? bold : regular });
      if (bad) await paragraph(bad, M + 420, y - 4, { size: 9, max: 100 }); y -= h;
    }
  } else for (let start = 1; start <= pieces; start += perTable) {
    const columns = Array.from({ length: Math.min(perTable, pieces - start + 1) }, (_, n) => start + n), w = Math.min(44, 300 / columns.length), left = INNER - w * columns.length;
    const head = async () => { box(M, y, INNER, 18, C.soft); await text(pieces > perTable ? `Pieces ${start} to ${columns.at(-1)}` : "Piece", M + 6, y - 4.5, { size: 8.5, font: bold, color: C.muted });
      for (const [n, p] of columns.entries()) { const o = r.outcomes[p - 1]; await text(String(p), M + left + n * w + w / 2 - 4, y - 4, { size: 9, font: bold, color: o === "rejected" ? C.bad : o === "rework" ? C.warn : C.ok, max: w }); } y -= 18; };
    room(60); await head();
    for (const c of r.checks) {
      const name = wrap(c.name, 9, regular, left - 14), h = name.length * 12.6 + (c.target ? 11 : 0) + 7;
      if (y - h < FOOT) { newPage(); await head(); }
      let at = await paragraph(c.name, M + 6, y - 4, { size: 9, max: left - 14 }); if (c.target) { await text(`Target ${c.target}`, M + 6, at, { size: 8, color: C.muted, max: left - 14 }); at -= 11; }
      for (const [n, p] of columns.entries()) { const v = c.cells.find((x) => x.piece === p); if (!v) continue; const x = M + left + n * w;
        if (v.result === "fail") box(x + 1, y - 1.5, w - 2, h - 3, C.badSoft);
        const size = v.text.length > 6 ? 7.5 : 9, tw = widthOf(v.text, size, v.result === "fail" ? bold : regular); await text(v.text, x + (w - tw) / 2, y - h / 2 + size / 2, { size, font: v.result === "fail" ? bold : regular, color: v.result === "fail" ? C.bad : v.result === "na" ? C.muted : C.ink, max: w }); }
      y -= h; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: C.line });
    }
    y -= 12;
  }
  const notes = r.checks.flatMap((c) => c.notes.map((n) => `${c.name}. ${n}`));
  if (notes.length) { room(40); await text("Notes on checks", M, y, { font: bold }); y -= 15; for (const n of notes) { const h = wrap(n, 9, regular, INNER).length * 12.6 + 3; room(h); await paragraph(n, M, y, { size: 9 }); y -= h; } }

  // Drawing and defects
  if (images.drawing) { await heading("Where the defects are", 230); const image = await embed(images.drawing, 1400); picture(image, M, y, INNER, 210); y -= 222;
    await text(`${r.drawing!.number} ${r.drawing!.version}. Numbers match the defects below.`, M, y + 6, { size: 8.5, color: C.muted }); y -= 8; }
  await heading(r.defects.length ? `Defects (${r.defects.length})` : "Defects", 90);
  if (!r.defects.length) { await text("None found.", M, y); y -= 18; }
  for (const d of r.defects) {
    const image = await embed(d.photoId ? images.photos.get(d.photoId) : null, 600), tx = image ? M + 132 : M, max = W - M - tx, body = wrap(d.description, 10, regular, max), h = Math.max(image ? 96 : 0, body.length * 14 + 40) + 12;
    room(h); if (image) picture(image, M, y, 120, 92);
    await text(`${d.no}. Piece ${d.piece}: ${d.category}`, tx, y, { size: 11, font: bold, max }); const at = await paragraph(d.description, tx, y - 17, { size: 10, max });
    await text(`${d.severity[0].toUpperCase()}${d.severity.slice(1)}. Action: ${d.action}. Code ${d.code}`, tx, at - 2, { size: 9, color: C.muted, max }); y -= h;
  }

  // Photos not already shown beside a defect
  const shown = new Set(r.defects.map((d) => d.photoId)), rest = r.photos.filter((p) => !shown.has(p.id) && images.photos.has(p.id));
  if (rest.length) {
    await heading("Product photos", 150); const pw = (INNER - 20) / 3, ph = pw * 0.75;
    for (let n = 0; n < rest.length; n += 3) { room(ph + 20); for (const [k, p] of rest.slice(n, n + 3).entries()) { const x = M + k * (pw + 10); picture(await embed(images.photos.get(p.id), 700), x, y, pw, ph); await text(p.caption || "Photo", x, y - ph - 4, { size: 8.5, color: C.muted, max: pw }); } y -= ph + 22; }
  }
  const left = r.photos.filter((p) => !images.photos.has(p.id)).length;
  if (left) { room(16); await text(`${left} more ${left === 1 ? "photo is" : "photos are"} on the screen version of this report.`, M, y, { size: 9, color: C.muted }); y -= 16; }

  if (r.tests.length) { await heading("Product tests", 40); for (const t of r.tests) { const line = `${t.title} (${t.code}): ${t.result === "na" ? "N/A" : t.result}${t.value ? `, ${t.value}` : ""}${t.note ? `. ${t.note}` : ""}`, h = wrap(line, 9.5, regular, INNER).length * 13.3 + 3; room(h); await paragraph(line, M, y, { color: t.result === "fail" ? C.bad : C.ink }); y -= h; } }
  if (r.followUp.length) { await heading("Follow-up", 40); for (const f of r.followUp) { room(16); await text(`${f.kind} ${f.number}: ${f.quantity} ${f.quantity === 1 ? "piece" : "pieces"}, ${f.status}`, M, y); y -= 15; } }

  await heading("Signatures", 70);
  const signers = [{ title: "Inspected by", name: r.inspector || "Not recorded", detail: "Submitted the inspection", at: r.submittedAt }, ...r.signatures.map((s) => ({ title: "Decided by", name: s.name, detail: s.meaning + (s.reason ? `. ${s.reason}` : ""), at: s.at }))];
  for (let n = 0; n < signers.length; n += 2) {
    const pair = signers.slice(n, n + 2), sw = (INNER - 14) / 2, h = Math.max(...pair.map((s) => wrap(s.detail, 9, regular, sw - 24).length)) * 12.6 + 56; room(h);
    for (const [k, s] of pair.entries()) { const x = M + k * (sw + 14); box(x, y, sw, h - 8, C.white, C.line); await text(s.title, x + 12, y - 9, { size: 8.5, color: C.muted }); await text(s.name, x + 12, y - 21, { size: 11, font: bold, max: sw - 24 }); await paragraph(s.detail, x + 12, y - 37, { size: 9, max: sw - 24 }); await text(date(s.at), x + 12, y - h + 22, { size: 8.5, color: C.muted }); }
    y -= h;
  }
  if (!r.decided) { room(16); await text("Not signed by a QA manager yet.", M, y, { color: C.warn, font: bold }); y -= 16; }

  const all = doc.getPages();
  for (const [n, p] of all.entries()) { page = p; const label = `Page ${n + 1} of ${all.length}`; p.drawLine({ start: { x: M, y: 34 }, end: { x: W - M, y: 34 }, thickness: 0.6, color: C.line });
    await text(`${r.number}, ${r.product.name}`.slice(0, 90), M, 28, { size: 8, color: C.muted, max: 380 }); p.drawText(label, { x: W - M - regular.widthOfTextAtSize(label, 8), y: 20, size: 8, font: regular, color: C.muted }); }
  return doc.save();
}
