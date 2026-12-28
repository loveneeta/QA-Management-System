import assert from "node:assert";
import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { NextRequest } from "next/server";
import { adminPool } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { POST as upload } from "../src/app/api/products/import/route";

type Any = any;
const HEAD = ["Picture", "Item number", "Name", "Category", "Length mm", "Width mm", "Height mm", "Allowed ± mm", "Weight kg", "Material", "Finish", "Notes", "Size in the name", "Still missing"];
async function run() {
  console.log("\n  M32 — SIZE SHEET\n"); let passed = 0, failed = 0;
  const check = async (name: string, fn: () => Promise<void>) => { try { await fn(); console.log(`  [PASS] ${name}`); passed++; } catch (e) { console.error(`  [FAIL] ${name} — ${e instanceof Error ? e.message : e}`); failed++; } };
  const id = crypto.randomBytes(4).toString("hex"), hash = await hashPassword("M32-Test-Only-Pass!"), tenants: string[] = [], sessions: Record<string, string> = {};
  for (const n of ["a", "b"]) tenants.push((await adminPool.query("INSERT INTO companies (code,name,domain,watermark_text,status) VALUES ($1,'M32 Tenant',$2,'M32','active') RETURNING id", [`M32${n}_${id}`, `m32${n}-${id}.test`])).rows[0].id);
  for (const [n, role, t] of [["admin", "COMPANY_ADMIN", tenants[0]], ["inspector", "QA_INSPECTOR", tenants[0]], ["other", "COMPANY_ADMIN", tenants[1]]]) {
    const u = (await adminPool.query("INSERT INTO users (email,password_hash,full_name,status,mfa_enabled) VALUES ($1,$2,$3,'active',false) RETURNING id", [`m32_${n}_${id}@test.internal`, hash, `M32 ${n}`])).rows[0].id;
    await adminPool.query("INSERT INTO tenant_memberships (tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,'active')", [t, u, role]); sessions[n] = (await createSession({ userId: u, tenantId: t, roleId: role })).sessionId;
  }
  for (const t of tenants) await adminPool.query("INSERT INTO products (tenant_id,sku,name,material,length_mm,status) VALUES ($1,'56100','Dining table','Teak',2600,'active'),($1,'55421-L','Coffee table',NULL,NULL,'active')", [t]);
  const send = async (who: string, rows: (string | number | null)[][], commit = false, head = HEAD) => {
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Products"); ws.addRow(head); rows.forEach((r) => ws.addRow(r));
    const form = new FormData(); form.set("file", new File([await wb.xlsx.writeBuffer() as BlobPart], "sizes.xlsx")); if (commit) form.set("commit", "true");
    const r = await upload(new NextRequest("http://localhost:3000/api/products/import", { method: "POST", body: form, headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessions[who]}` } })); return { status: r.status, body: (await r.json()) as Any };
  };
  const line = (sku: string | number, l: Any = null, w: Any = null, h: Any = null, tol: Any = null, material: Any = null, name: Any = null) => [null, sku, name, null, l, w, h, tol, null, material, null, null, null, "Sizes"];
  const product = async (sku: string, t = 0) => (await adminPool.query("SELECT name,material,length_mm l,width_mm w,height_mm h,tolerance_mm::float t FROM products WHERE tenant_id=$1 AND sku=$2", [tenants[t], sku])).rows[0];
  const filled = [line(56100, 2550, 1000, 760, 1.5), line("55421-l", 900, 900, 400, 2, "Mango wood", "Round coffee table")];
  await check("The preview shows what changes and saves nothing", async () => {
    const r = await send("admin", filled); assert.strictEqual(r.status, 200, JSON.stringify(r.body)); assert.deepStrictEqual([r.body.kind, r.body.counts.ready, r.body.counts.errors, r.body.imported], ["sizes", 2, 0, 0]);
    assert.match(r.body.rows[0].changes, /length 2600 → 2550, width 1000/); assert.strictEqual((await product("56100")).l, 2600);
  });
  await check("Confirming saves the sizes in this company only, and records it", async () => {
    assert.strictEqual((await send("admin", filled, true)).body.imported, 2); assert.deepStrictEqual(await product("56100"), { name: "Dining table", material: "Teak", l: 2550, w: 1000, h: 760, t: 1.5 });
    assert.deepStrictEqual(await product("55421-L"), { name: "Round coffee table", material: "Mango wood", l: 900, w: 900, h: 400, t: 2 }); assert.strictEqual((await product("56100", 1)).l, 2600);
    assert.strictEqual((await adminPool.query("SELECT 1 FROM audit_logs WHERE tenant_id=$1 AND action='PRODUCT_SIZES_IMPORTED'", [tenants[0]])).rowCount, 1);
  });
  await check("Empty cells and the same values change nothing", async () => {
    const r = await send("admin", [line("56100"), filled[1]], true); assert.deepStrictEqual([r.body.counts.ready, r.body.counts.existing, r.body.imported], [0, 2, 0]); assert.strictEqual((await product("56100")).material, "Teak");
  });
  await check("One mistake stops the whole file, and says which row", async () => {
    const r = await send("admin", [line("56100", 2000, 900, 750), line("55421-L", "90cm", 90, 40), line("99999", 100, 100, 100), line("56100", 1, 1, 1)], true);
    assert.deepStrictEqual([r.body.counts.errors, r.body.imported], [3, 0]); assert.match(r.body.rows[1].error, /Length mm must be a whole number/); assert.match(r.body.rows[2].error, /No product/); assert.match(r.body.rows[3].error, /twice/); assert.strictEqual((await product("56100")).l, 2550);
  });
  await check("Centimetres typed by mistake are pointed out", async () => { assert.match((await send("admin", [line("56100", 255, 100, 76)])).body.rows[0].warning, /centimetres/); });
  await check("Only people who manage products can use it, and other files are refused clearly", async () => {
    assert.strictEqual((await send("inspector", filled, true)).status, 403); assert.strictEqual((await send("admin", filled, true, ["A", "B"])).status, 400);
  });
  console.log(`\n  ${passed} passed, ${failed} failed\n`); process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
