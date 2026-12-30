import { strFromU8, unzipSync } from "fflate";

/** The cells of the first sheet as text. Small and forgiving, so files saved by Excel, Numbers or Google Sheets all work. */
export function readRows(archive: Record<string, Uint8Array>): string[][] {
  const xml = (path: string) => {
    const bytes = archive[path];
    if (!bytes) throw new Error(`Workbook is missing ${path}.`);
    return strFromU8(bytes).replace(/^\uFEFF/, "");
  };
  const decode = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&lt;/g,"<").replace(/&gt;/g,">")
    .replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,"&");
  const sharedXml = archive["xl/sharedStrings.xml"] ? xml("xl/sharedStrings.xml") : "";
  const shared = [...sharedXml.matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g)]
    .map(m=>[...m[1].matchAll(/<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g)].map(t=>decode(t[1])).join(""));
  const sheet = xml("xl/worksheets/sheet1.xml");
  const rows: string[][] = [];
  for (const row of sheet.matchAll(/<(?:\w+:)?row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
    const values: string[] = [];
    for (const cell of row[1].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const ref = cell[1].match(/\br="([A-Z]+)\d+"/i)?.[1]?.toUpperCase();
      if (!ref) continue;
      let col = 0; for (const c of ref) col = col * 26 + c.charCodeAt(0) - 64;
      const body = cell[2] || "";
      const type = cell[1].match(/\bt="([^"]+)"/)?.[1];
      const raw = body.match(/<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];
      const inline = [...body.matchAll(/<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g)].map(t=>decode(t[1])).join("");
      values[col - 1] = type === "s" && raw != null ? shared[Number(raw)] || "" : type === "inlineStr" ? inline : raw == null ? "" : decode(raw);
    }
    rows.push(values);
  }
  return rows;
}

export type ExcelFile = { rows: string[][]; date1904: boolean };
export const MAX_FILE = 8_000_000;
/** Reads an uploaded workbook, or says in plain words why it cannot be used. */
export async function readExcel(file: unknown): Promise<ExcelFile | { problem: string }> {
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".xlsx") || !file.size || file.size > MAX_FILE) return { problem: "Choose an Excel file (.xlsx) under 8 MB." };
  try {
    const archive = unzipSync(new Uint8Array(await file.arrayBuffer())), book = archive["xl/workbook.xml"] ? strFromU8(archive["xl/workbook.xml"]) : "";
    return { rows: readRows(archive), date1904: /date1904="(1|true)"/i.test(book) };
  } catch (error) { console.error("Excel file could not be read:", error); return { problem: "This file could not be read. Save it as Excel Workbook (.xlsx) and try again." }; }
}

/** Finds each column by its heading, in any order. Returns null when a needed heading is missing. */
export function byHeading<K extends string>(rows: string[][], columns: Record<K, string>, needed: NoInfer<K>[]) {
  const same = (v: string) => (v || "").trim().toLowerCase(), header = Array.from(rows[0] || [], same), at = Object.fromEntries(Object.entries(columns).map(([k, title]) => [k, header.indexOf(same(title as string))])) as Record<K, number>;
  const missing = needed.filter((k) => at[k] < 0).map((k) => columns[k]); if (missing.length) return { missing };
  return { lines: rows.slice(1).map((cells, n) => ({ row: n + 2, get: (k: K) => (at[k] < 0 ? "" : String(cells[at[k]] ?? "").trim()) })).filter((l) => (Object.keys(columns) as K[]).some((k) => l.get(k))) };
}

/** Excel keeps a date as a day count. People also type 31/12/2026, 31-12-2026 or 2026-12-31. Returns null when it is not a real date. */
export function excelDate(value: string, date1904 = false): string | null {
  const make = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d && y >= 2000 && y < 2100 ? t.toISOString().slice(0, 10) : null; };
  if (/^\d{5}(\.\d+)?$/.test(value)) { const t = new Date(Date.UTC(1899, 11, 30) + (Math.floor(Number(value)) + (date1904 ? 1462 : 0)) * 864e5); return make(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); }
  const iso = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/), day = value.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  return iso ? make(+iso[1], +iso[2], +iso[3]) : day ? make(+day[3], +day[2], +day[1]) : null;
}
