import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { unzipSync } from "fflate";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { withTenantContext } from "@/db";
import { recordAuditEvent } from "@/lib/audit";
import { readRows } from "@/lib/excel/read";
import { isSizeSheet, readSizeSheet, saveSizeSheet } from "@/lib/products/size-sheet";

/** A catalogue of 1 lakh products is 20 files of this size. */
const MAX_ROWS = 5000;
const headings = ["SKU", "Name", "Category code", "Description", "Material", "Finish",
  "Length mm", "Width mm", "Height mm", "Weight kg", "Tolerance mm"];
const number = (value: string, integer: boolean) => {
  if (!value) return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && (!integer || Number.isInteger(n)) ? n : NaN;
};
export async function GET(req: NextRequest) {
  const session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(session.user.roleId, "products:manage") && !session.user.isSuperAdmin)
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Products");
  sheet.addRow(headings);
  sheet.getRow(1).font = { bold: true };
  sheet.columns = headings.map(() => ({ width: 20 }));
  const bytes = await workbook.xlsx.writeBuffer();
  return new NextResponse(bytes as BodyInit, { headers: {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": 'attachment; filename="product-import-template.xlsx"',
  } });
}

export async function POST(req: NextRequest) {
  const session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(session.user.roleId, "products:manage") && !session.user.isSuperAdmin)
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".xlsx") || file.size > 8_000_000 || !file.size)
    return NextResponse.json({ error: "Select an .xlsx file under 8 MB." }, { status: 400 });
  const commit = form?.get("commit") === "true";
  let rowsFromSheet: string[][];
  try {
    const archive = unzipSync(new Uint8Array(await file.arrayBuffer()));
    rowsFromSheet = readRows(archive);
  } catch (error) {
    console.error("Product Excel import parse failed:", error);
    return NextResponse.json({ error: "This file is not a readable .xlsx workbook. Download the template and save your sheet as Excel Workbook (.xlsx), then try again." }, { status: 400 });
  }
  if (rowsFromSheet.length && isSizeSheet(rowsFromSheet[0])) {
    if (rowsFromSheet.length > MAX_ROWS + 1) return NextResponse.json({ error: `Update at most ${MAX_ROWS.toLocaleString("en-IN")} products at once.` }, { status: 400 });
    const { tenantId, userId, isSuperAdmin, roleId } = session.user;
    const sizes = await withTenantContext({ tenantId, userId, isSuperAdmin }, async (client) => {
      const rows = await readSizeSheet(client, tenantId, rowsFromSheet);
      return { rows, imported: commit && !rows.some((r) => r.status === "error") ? await saveSizeSheet(client, tenantId, rows) : 0 };
    });
    if (sizes.imported) await recordAuditEvent({ tenantId, userId, actorRole: roleId, action: "PRODUCT_SIZES_IMPORTED", entityType: "product", entityId: tenantId,
      changes: { count: sizes.imported, fileName: file.name, products: sizes.rows.filter((r) => r.status === "ready").map((r) => `${r.sku}: ${r.changes}`) }, ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1" });
    const count = (status: string) => sizes.rows.filter((r) => r.status === status).length;
    return NextResponse.json({ kind: "sizes", imported: sizes.imported, rows: sizes.rows.map(({ row, sku, name, status, changes, warning, error }) => ({ row, sku, name, status, changes, warning, error })), counts: { ready: count("ready"), existing: count("no change"), errors: count("error") } });
  }
  if (!rowsFromSheet.length || headings.some((h, i) => (rowsFromSheet[0][i] || "").trim().toLowerCase() !== h.toLowerCase()))
    return NextResponse.json({ error: "The columns do not match. Use the template from this screen, or the size sheet, without renaming its columns." }, { status: 400 });
  if (rowsFromSheet.length > MAX_ROWS + 1) return NextResponse.json({ error: `Import at most ${MAX_ROWS.toLocaleString("en-IN")} products at once.` }, { status: 400 });

  const result = await withTenantContext({ tenantId: session.user.tenantId, userId: session.user.userId,
    isSuperAdmin: session.user.isSuperAdmin }, async client => {
    const categoryResult = await client.query("SELECT id,code FROM product_categories WHERE tenant_id=$1", [session.user.tenantId]);
    const productResult = await client.query("SELECT sku FROM products WHERE tenant_id=$1 AND (sku=ANY($2::text[]) OR upper(sku)=ANY($2::text[]))",
      [session.user.tenantId, rowsFromSheet.slice(1).map((cells) => (cells[0] || "").toUpperCase()).filter(Boolean)]);
    const categories = new Map(categoryResult.rows.map(r => [String(r.code).toUpperCase(), r.id as string]));
    const existing = new Set(productResult.rows.map(r => String(r.sku).toUpperCase()));
    const seen = new Set<string>();
    const rows: {row:number;sku:string;name:string;categoryCode:string;categoryId:string|null;description:string|null;
      material:string|null;finish:string|null;length:number|null;width:number|null;height:number|null;
      weight:number|null;tolerance:number|null;status:string;error?:string}[] = [];
    for (let index = 1; index < rowsFromSheet.length; index++) {
      const cells = headings.map((_, i) => rowsFromSheet[index][i] || "");
      if (cells.every(v => !v)) continue;
      const [skuRaw,name,category,description,material,finish] = cells;
      const sku = skuRaw.toUpperCase();
      const [length,width,height,weight,tolerance] = cells.slice(6).map((v,i) => number(v,i<3));
      const errors: string[] = [];
      if (sku.length < 2 || sku.length > 100) errors.push("SKU must be 2–100 characters");
      if (name.length < 2 || name.length > 255) errors.push("Name must be 2–255 characters");
      if (material.length > 100 || finish.length > 100) errors.push("Material or finish is too long");
      if ([length,width,height,weight,tolerance].some(Number.isNaN)) errors.push("Size, weight and tolerance must be positive numbers; dimensions must be whole mm");
      if (weight != null && weight > 9999999) errors.push("Weight is too large");
      if (tolerance != null && tolerance > 999.99) errors.push("Tolerance is too large");
      if (seen.has(sku)) errors.push("Duplicate SKU in sheet");
      seen.add(sku);
      rows.push({row:index+1,sku,name,categoryCode:category.toUpperCase(),categoryId:categories.get(category.toUpperCase()) || null,
        description:description || null,material:material || null,finish:finish || null,
        length,width,height,weight,tolerance,
        status:errors.length?"error":existing.has(sku)?"already exists":"ready",
        ...(errors.length?{error:errors.join("; ")}:{}),
      });
    }
    if (!commit || rows.some(r => r.status === "error")) return { rows, imported:0 };
    for (const code of new Set(rows.filter(r=>r.status==="ready"&&r.categoryCode&&!categories.has(r.categoryCode)).map(r=>r.categoryCode))) {
      const categoryName=code.toLowerCase().split(/[-_\s]+/).filter(Boolean).map(part=>part[0].toUpperCase()+part.slice(1)).join(" ").slice(0,100);
      const created=await client.query(`INSERT INTO product_categories(tenant_id,name,code)
        VALUES($1,$2,$3) ON CONFLICT(tenant_id,code) DO NOTHING RETURNING id`,
        [session.user.tenantId,categoryName,code]);
      const categoryId=created.rows[0]?.id || (await client.query(
        "SELECT id FROM product_categories WHERE tenant_id=$1 AND code=$2",[session.user.tenantId,code])).rows[0]?.id;
      if(categoryId)categories.set(code,categoryId);
    }
    // One statement for the whole file, so thousands of rows save in about the time one used to take.
    const ready = rows.filter((r) => r.status === "ready").map((r) => ({ ...r, categoryId: r.categoryId || categories.get(r.categoryCode) || null }));
    const imported = (await client.query(`INSERT INTO products
      (tenant_id,category_id,sku,name,description,material,finish,length_mm,width_mm,height_mm,weight_kg,tolerance_mm,status)
      SELECT $1,"categoryId",sku,name,description,material,finish,length,width,height,weight,tolerance,'active'
      FROM jsonb_to_recordset($2::jsonb) AS r("categoryId" uuid,sku text,name text,description text,material text,finish text,
        length int,width int,height int,weight numeric,tolerance numeric)
      ON CONFLICT (tenant_id,sku) DO NOTHING RETURNING id`, [session.user.tenantId, JSON.stringify(ready)])).rowCount || 0;
    return { rows, imported };
  });
  if (result.imported) await recordAuditEvent({ tenantId:session.user.tenantId,userId:session.user.userId,
    actorRole:session.user.roleId,action:"PRODUCTS_IMPORTED",entityType:"product",entityId:session.user.tenantId,
    changes:{count:result.imported,fileName:file.name},ipAddress:req.headers.get("x-forwarded-for") || "127.0.0.1" });
  return NextResponse.json({ ...result, counts:{ready:result.rows.filter(r=>r.status==="ready").length,
    existing:result.rows.filter(r=>r.status==="already exists").length,
    errors:result.rows.filter(r=>r.status==="error").length} });
}
