import ExcelJS from "exceljs";
import { NextResponse } from "next/server";

type Column = { title: string; width: number; note: string; needed?: boolean; list?: string; text?: boolean; date?: boolean };
type Template = { sheet: string; file: string; columns: Column[]; example: (string | number)[]; hints: string[]; lists: Record<string, string[]>; rows?: number };

const send = async (book: ExcelJS.Workbook, file: string) => new NextResponse(await book.xlsx.writeBuffer() as BodyInit, { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${file}"`, "Cache-Control": "private, no-store" } });

/** A workbook to fill in: the sheet itself, how to fill it, and the names that may be chosen. The first sheet is the one that is read back. */
export async function templateResponse({ sheet, file, columns, example, hints, lists, rows = 500 }: Template): Promise<NextResponse> {
  const book = new ExcelJS.Workbook(), dark = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F1F1F" } } as const, font = { name: "Arial", size: 10 }, white = { ...font, bold: true, color: { argb: "FFFFFFFF" } };
  const main = book.addWorksheet(sheet, { views: [{ state: "frozen", ySplit: 1 }] }); main.columns = columns.map((c) => ({ header: c.title, width: c.width, style: { font, ...(c.date ? { numFmt: "dd/mm/yyyy" } : c.text ? { numFmt: "@" } : {}) } }));
  main.getRow(1).height = 24; main.getRow(1).eachCell((cell) => { cell.font = white; cell.fill = dark; cell.numFmt = "General"; cell.alignment = { vertical: "middle", wrapText: true }; });
  const help = book.addWorksheet("How to fill"); help.columns = [{ width: 26 }, { width: 14 }, { width: 70 }, { width: 28 }];
  help.addRow(["Column", "Needed?", "What to write", "Example"]).eachCell((cell) => { cell.font = white; cell.fill = dark; });
  columns.forEach((c, i) => { const r = help.addRow([c.title, c.needed ? "Yes" : "Optional", c.note, example[i] ?? ""]); r.font = font; r.alignment = { wrapText: true, vertical: "top" }; });
  help.addRow([]); hints.forEach((h) => { const r = help.addRow([h]); r.font = font; });
  const names = Object.keys(lists); if (!names.length) return send(book, file);
  const choices = book.addWorksheet("Lists"); choices.columns = names.map((n) => ({ header: n, width: 40, style: { font } })); choices.getRow(1).font = { ...font, bold: true };
  names.forEach((n, c) => lists[n].forEach((v, r) => { choices.getCell(r + 2, c + 1).value = v; }));
  columns.forEach((c, i) => { const n = c.list ? names.indexOf(c.list) : -1; if (n < 0 || !lists[names[n]].length) return; const letter = String.fromCharCode(65 + n), to = lists[names[n]].length + 1;
    // The list helps people choose. The import does the real check, so other spellings are not blocked here.
    for (let r = 2; r <= rows + 1; r++) main.getCell(r, i + 1).dataValidation = { type: "list", allowBlank: true, showErrorMessage: false, formulae: [`Lists!$${letter}$2:$${letter}$${to}`] }; });
  return send(book, file);
}
