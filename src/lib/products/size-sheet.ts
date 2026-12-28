import type { PoolClient } from "pg";

/** The size sheet lists products that already exist, so it fills in their details instead of adding products. */
const COLUMNS = { sku: "Item number", name: "Name", length_mm: "Length mm", width_mm: "Width mm", height_mm: "Height mm", tolerance_mm: "Allowed ± mm", weight_kg: "Weight kg", material: "Material", finish: "Finish", description: "Notes" } as const;
type Field = Exclude<keyof typeof COLUMNS, "sku">;
const FIELDS = Object.keys(COLUMNS).filter((k) => k !== "sku") as Field[];
const LABEL: Record<Field, string> = { name: "name", length_mm: "length", width_mm: "width", height_mm: "height", tolerance_mm: "allowed ±", weight_kg: "weight", material: "material", finish: "finish", description: "notes" };
const SIZES = ["length_mm", "width_mm", "height_mm"] as const, LIMIT: Partial<Record<Field, number>> = { length_mm: 100_000, width_mm: 100_000, height_mm: 100_000, tolerance_mm: 999.99, weight_kg: 9_999_999 }, LONGEST: Partial<Record<Field, number>> = { name: 255, material: 100, finish: 100, description: 2000 };
export type SizeRow = { row: number; sku: string; name: string; status: "ready" | "no change" | "error"; changes: string; warning?: string; error?: string; id?: string; values: Partial<Record<Field, string | number>> };

const same = (a: string) => a.trim().toLowerCase();
export const isSizeSheet = (header: string[]) => [COLUMNS.sku, COLUMNS.length_mm, COLUMNS.width_mm, COLUMNS.height_mm].every((h) => Array.from(header, (x) => same(x || "")).includes(same(h)));

/** Compares the sheet with the products. An empty cell never clears what is already saved. */
export async function readSizeSheet(client: PoolClient, tenantId: string, sheet: string[][]): Promise<SizeRow[]> {
  const header = Array.from(sheet[0], (x) => same(x || "")), at = (k: keyof typeof COLUMNS) => header.indexOf(same(COLUMNS[k])), cell = (cells: string[], k: keyof typeof COLUMNS) => (at(k) < 0 ? "" : String(cells[at(k)] ?? "").trim());
  const lines = sheet.slice(1).map((cells, n) => ({ cells, row: n + 2, sku: cell(cells, "sku") })).filter((l) => l.sku || FIELDS.some((f) => cell(l.cells, f)));
  const found = new Map((await client.query("SELECT id,sku,name,description,material,finish,length_mm,width_mm,height_mm,tolerance_mm,weight_kg FROM products WHERE tenant_id=$1 AND upper(sku)=ANY($2::text[])", [tenantId, lines.map((l) => l.sku.toUpperCase())])).rows.map((p) => [String(p.sku).toUpperCase(), p]));
  const seen = new Set<string>();
  return lines.map(({ cells, row, sku }): SizeRow => {
    const product = found.get(sku.toUpperCase()), errors: string[] = [], values: SizeRow["values"] = {}, said: string[] = [];
    if (!sku) errors.push("The item number is missing"); else if (!product) errors.push("No product has this item number"); else if (seen.has(sku.toUpperCase())) errors.push("This item number is in the sheet twice");
    seen.add(sku.toUpperCase());
    for (const f of FIELDS) {
      const text = cell(cells, f); if (!text) continue;
      const most = LIMIT[f]; let value: string | number = text;
      if (most) { value = Number(text); if (!Number.isFinite(value) || value <= 0 || value > most || ((SIZES as readonly string[]).includes(f) && !Number.isInteger(value))) { errors.push(`${COLUMNS[f]} must be a ${(SIZES as readonly string[]).includes(f) ? "whole number" : "number"} above 0, without units`); continue; } value = Math.round(value * 1000) / 1000; }
      else if (text.length > LONGEST[f]! || (f === "name" && text.length < 2)) { errors.push(`${COLUMNS[f]} is too ${text.length < 2 ? "short" : "long"}`); continue; }
      const old = product?.[f] ?? null; if (old !== null && (most ? Number(old) === value : String(old) === value)) continue;
      values[f] = value; said.push(old === null || old === "" ? `${LABEL[f]} ${f === "description" ? "added" : value}` : `${LABEL[f]} ${f === "description" ? "changed" : `${most ? Number(old) : old} → ${value}`}`);
    }
    const all = SIZES.map((f) => Number(values[f] ?? product?.[f] ?? 0)), centimetres = SIZES.some((f) => values[f] !== undefined) && all.every((v) => v > 0 && v < 300);
    return { row, sku, name: String(values.name || product?.name || cell(cells, "name")), id: product?.id, values, changes: said.join(", "), status: errors.length ? "error" : said.length ? "ready" : "no change",
      ...(errors.length ? { error: errors.join(". ") } : {}), ...(centimetres && !errors.length ? { warning: "Very small. Were these centimetres? Sizes must be in millimetres" } : {}) };
  });
}

export async function saveSizeSheet(client: PoolClient, tenantId: string, rows: SizeRow[]): Promise<number> {
  const ready = rows.filter((r) => r.status === "ready").map((r) => ({ id: r.id, ...r.values })); if (!ready.length) return 0;
  return (await client.query(`UPDATE products p SET name=coalesce(r.name,p.name),description=coalesce(r.description,p.description),material=coalesce(r.material,p.material),finish=coalesce(r.finish,p.finish),length_mm=coalesce(r.length_mm,p.length_mm),
      width_mm=coalesce(r.width_mm,p.width_mm),height_mm=coalesce(r.height_mm,p.height_mm),tolerance_mm=coalesce(r.tolerance_mm,p.tolerance_mm),weight_kg=coalesce(r.weight_kg,p.weight_kg),updated_at=now()
    FROM jsonb_to_recordset($2::jsonb) AS r(id uuid,name text,description text,material text,finish text,length_mm int,width_mm int,height_mm int,tolerance_mm numeric,weight_kg numeric) WHERE p.tenant_id=$1 AND p.id=r.id`, [tenantId, JSON.stringify(ready)])).rowCount || 0;
}
