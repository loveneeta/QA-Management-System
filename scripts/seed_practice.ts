/**
 * Fills the practice company (NOBLE_UAT) with sample people, orders and inspections: `npm run practice:fill`.
 * Everything goes through the app's own routes, so the sample follows the same rules as real work.
 * It touches no other company, and works only on a database on this computer because the sample passwords are written here.
 */
import { NextRequest } from "next/server";
import sharp from "sharp";
import { adminPool } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { stageTopics } from "../src/lib/manufacturing";
import { PATCH as moveComplaint, POST as addComplaint } from "../src/app/api/complaints/route";
import { POST as addCustomer } from "../src/app/api/customers/route";
import { POST as ship } from "../src/app/api/dispatch/shipments/route";
import { POST as addFloor } from "../src/app/api/floors/route";
import { GET as routes, POST as route } from "../src/app/api/manufacturing/route";
import { GET as orders, POST as addOrder } from "../src/app/api/orders/route";
import { POST as addDrawing } from "../src/app/api/products/[id]/drawings/route";
import { PUT as setPhoto } from "../src/app/api/products/[id]/photo/route";
import { POST as addProduct } from "../src/app/api/products/route";
import { POST as logProduction } from "../src/app/api/production/route";
import { POST as upload } from "../src/app/api/qc/evidence/upload/route";
import { POST as approve } from "../src/app/api/qc/inspections/[id]/approve/route";
import { GET as readInspection, PATCH as saveInspection } from "../src/app/api/qc/inspections/[id]/route";
import { POST as startInspection } from "../src/app/api/qc/inspections/route";
import { PATCH as repair } from "../src/app/api/qc/rework/[id]/route";

type Any = any;
type Handler = (req: NextRequest, ctx: Any) => Promise<Response>;
const SENIOR = { email: "senior.qa@noblecrafts.com", password: "SeniorQA2026!" };
const PASSWORD = "Practice2026!";
const PEOPLE = {
  admin: { email: "admin@practice.internal", name: "Meera Joshi (Sample admin)", role: "COMPANY_ADMIN" },
  inspector: { email: "inspector@practice.internal", name: "Ravi Meena (Sample inspector)", role: "QA_INSPECTOR" },
  supervisor: { email: "supervisor@practice.internal", name: "Imran Khan (Sample supervisor)", role: "PRODUCTION_SUPERVISOR" },
};

const wood = "#8a5a34", dark = "#5f3b20", brass = "#c79a3b";
const box = (x: number, y: number, w: number, h: number, fill = wood) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${fill}"/>`;
const PRODUCTS = [
  { sku: "NH-CH-01", name: "Carved sheesham dining chair", category: "Furniture", material: "Sheesham wood", finish: "Walnut polish", size: [480, 450, 950], art: box(280, 90, 24, 420) + box(496, 90, 24, 420) + box(280, 90, 240, 34) + box(330, 124, 16, 170, dark) + box(392, 124, 16, 170, dark) + box(454, 124, 16, 170, dark) + box(262, 294, 276, 34) + box(300, 420, 200, 14, dark) },
  { sku: "NH-ST-02", name: "Teak side table", category: "Furniture", material: "Teak wood", finish: "Natural oil", size: [450, 450, 550], art: box(230, 190, 340, 34) + box(254, 224, 292, 46, dark) + box(254, 224, 26, 290) + box(520, 224, 26, 290) + `<circle cx="400" cy="247" r="8" fill="${brass}"/>` },
  { sku: "NH-CB-03", name: "Brass inlay cabinet", category: "Furniture", material: "Mango wood", finish: "Dark antique", size: [900, 400, 1200], art: box(240, 90, 320, 390, dark) + box(256, 108, 138, 350) + box(406, 108, 138, 350) + `<g fill="none" stroke="${brass}" stroke-width="6"><path d="M325 190l44 90-44 90-44-90zM475 190l44 90-44 90-44-90z"/></g>` + box(256, 480, 22, 40, dark) + box(522, 480, 22, 40, dark) },
  { sku: "NH-MF-04", name: "Round carved mirror frame", category: "Home decor", material: "Mango wood", finish: "Matte white wash", size: [700, 700, 40], art: `<circle cx="400" cy="300" r="200" fill="${wood}"/><circle cx="400" cy="300" r="176" fill="none" stroke="${dark}" stroke-width="10" stroke-dasharray="26 14"/><circle cx="400" cy="300" r="145" fill="#dfe6ea"/>` },
  { sku: "NH-BS-05", name: "Iron and wood bookshelf", category: "Furniture", material: "Acacia and iron", finish: "Clear matte", size: [1000, 350, 1800], art: box(270, 70, 14, 450, "#2b2b2b") + box(516, 70, 14, 450, "#2b2b2b") + [90, 200, 310, 420, 490].map((y) => box(262, y, 276, 20)).join("") },
];
const picture = async (art: string, note: string, mark = "") => `data:image/jpeg;base64,${(await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 800 600"><rect width="800" height="600" fill="#ece7e0"/><rect y="500" width="800" height="100" fill="#d6cec3"/>${art}${mark}<text x="784" y="586" font-family="Helvetica" font-size="17" text-anchor="end" fill="#555">${note}</text></svg>`)).jpeg({ quality: 88 }).toBuffer()).toString("base64")}`;
/** Front view: the outline, the top and two legs, in millimetres. */
const drawing = (w: number, h: number) => {
  const out: (string | number)[] = [0, "SECTION", 2, "ENTITIES"], line = (a: number, b: number, c: number, d: number) => out.push(0, "LINE", 8, "OUTLINE", 10, a, 20, b, 11, c, 21, d);
  const rect = (x: number, y: number, a: number, b: number) => { line(x, y, x + a, y); line(x + a, y, x + a, y + b); line(x + a, y + b, x, y + b); line(x, y + b, x, y); };
  rect(0, h - 30, w, 30); rect(30, 0, 40, h - 30); rect(w - 70, 0, 40, h - 30); rect(70, h - 110, w - 140, 80); out.push(0, "ENDSEC", 0, "EOF"); return Buffer.from(out.join("\n")).toString("base64");
};

async function main() {
  const url = new URL(process.env.DATABASE_ADMIN_URL || "postgres://missing");
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || process.env.NODE_ENV === "production" || process.env.APP_ENV === "production") throw new Error("This works only with the database on your own computer.");
  const company = (await adminPool.query("SELECT id FROM companies WHERE code='NOBLE_UAT' AND settings->>'is_uat'='true'")).rows[0]; if (!company) throw new Error("There is no practice company here.");
  const tenant = company.id as string;
  if ((await adminPool.query("SELECT 1 FROM production_orders WHERE tenant_id=$1 LIMIT 1", [tenant])).rowCount) throw new Error("The practice company already has orders, so nothing was added.");
  const senior = (await adminPool.query("SELECT u.id FROM users u JOIN tenant_memberships m ON m.user_id=u.id WHERE u.email=$1 AND m.tenant_id=$2 AND m.role_id='QA_MANAGER'", [SENIOR.email, tenant])).rows[0]; if (!senior) throw new Error("The Senior QA demo account is missing from the practice company.");

  const ids: Record<string, string> = { senior: senior.id }, sessions: Record<string, string> = {}, hash = await hashPassword(PASSWORD), client = await adminPool.connect();
  try {
    await client.query("BEGIN"); await client.query("SELECT set_config('app.is_super_admin','true',true)");
    for (const [key, p] of Object.entries(PEOPLE)) {
      ids[key] = (await client.query("INSERT INTO users (email,password_hash,full_name,status,mfa_enabled) VALUES ($1,$2,$3,'active',false) ON CONFLICT (email) DO UPDATE SET full_name=EXCLUDED.full_name RETURNING id", [p.email, hash, p.name])).rows[0].id;
      await client.query("INSERT INTO tenant_memberships (tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,'active') ON CONFLICT DO NOTHING", [tenant, ids[key], p.role]);
    }
    await client.query("COMMIT");
  } catch (e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
  for (const [key, id] of Object.entries(ids)) sessions[key] = (await createSession({ userId: id, tenantId: tenant, roleId: key === "senior" ? "QA_MANAGER" : PEOPLE[key as keyof typeof PEOPLE].role })).sessionId;

  const ok = async (h: Handler, who: string, path: string, method = "GET", body?: unknown, id = "") => {
    const r = await h(new NextRequest(`http://localhost:3000${path}`, { method, headers: { "Content-Type": "application/json", Cookie: `${SESSION_COOKIE_NAME}=${sessions[who]}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), { params: Promise.resolve({ id }) });
    const json = (await r.json().catch(() => ({}))) as Any; if (r.status >= 300) throw new Error(`${who} ${method} ${path}: ${r.status} ${JSON.stringify(json).slice(0, 300)}`); return json;
  };
  const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

  for (const [code, name] of [["ASM", "Assembly floor"], ["FIN", "Polishing and finishing"]]) await ok(addFloor, "admin", "/api/floors", "POST", { code, name });
  // Supervisors see work by floor; the inspector works on one, so inspections are tagged with it by themselves.
  await adminPool.query("INSERT INTO user_floor_assignments (tenant_id,user_id,floor_id) SELECT $1,x.u,f.id FROM factory_floors f CROSS JOIN (VALUES ($2::uuid,'ASM,FIN'),($3::uuid,'ASM')) x(u,codes) WHERE f.tenant_id=$1 AND f.code=ANY(string_to_array(x.codes,',')) ON CONFLICT DO NOTHING", [tenant, ids.supervisor, ids.inspector]);
  const department = (await adminPool.query("INSERT INTO factory_departments (tenant_id,floor_id,name,code) SELECT $1,id,'Finishing','FINISHING' FROM factory_floors WHERE tenant_id=$1 AND code='FIN' RETURNING id", [tenant])).rows[0].id;
  const customers: string[] = [];
  for (const [code, name, address] of [["SAMPLE-1", "Oakline Interiors (sample)", "Hamburg, Germany"], ["SAMPLE-2", "Harbour Home Store (sample)", "Boston, USA"]]) customers.push((await ok(addCustomer, "admin", "/api/customers", "POST", { code, name, address })).customer.id);
  const categories = (await adminPool.query("SELECT id,name FROM product_categories WHERE tenant_id=$1", [tenant])).rows, products: Record<string, { id: string; art: string }> = {};
  for (const p of PRODUCTS) {
    const [lengthMm, widthMm, heightMm] = p.size, categoryId = categories.find((c) => c.name.toLowerCase() === p.category.toLowerCase())?.id;
    const id = (await ok(addProduct, "admin", "/api/products", "POST", { sku: p.sku, name: p.name, ...(categoryId ? { categoryId } : {}), material: p.material, finish: p.finish, lengthMm, widthMm, heightMm, toleranceMm: 2 })).product.id;
    products[p.sku] = { id, art: p.art }; await ok(setPhoto, "senior", `/api/products/${id}/photo`, "PUT", { photo: await picture(p.art, "Sample picture") }, id);
    if (p.size[2] > 100) await ok(addDrawing, "admin", `/api/products/${id}/drawings`, "POST", { drawingNumber: `${p.sku}-D1`, title: `${p.name}, front view`, version: "v1.0", fileName: `${p.sku}.dxf`, fileBase64: drawing(lengthMm, heightMm) }, id);
  }

  /** One order line and the steps people take on it. */
  const start = async (number: string, sku: string, quantity: number, customer: number, due: number, priority = "standard") => {
    const order = (await ok(addOrder, "admin", "/api/orders", "POST", { customerId: customers[customer], orderNumber: number, targetDispatchDate: day(due), priority, notes: "Sample order for practice", stageDates: { assembly_fit: day(Math.round(due / 4)), polishing: day(Math.round(due / 2)), packing: day(due - 2), dispatch: day(due) }, stageAssignees: { assembly_fit: ids.inspector, polishing: ids.inspector, packing: ids.senior, dispatch: ids.supervisor }, items: [{ productId: products[sku].id, orderedQuantity: quantity, routing: { sourcing: "in_house", entryStage: "assembly" } }] })).order.id as string;
    const item = (await ok(orders, "senior", `/api/orders?id=${order}`)).orders[0].items[0], line = item.id as string, plan = item.routing.id as string, art = products[sku].art;
    await ok(route, "senior", "/api/manufacturing", "POST", { action: "assign", planId: plan, userId: ids.inspector });
    const step = async (who: string, name: string) => {
      const d = await ok(routes, "senior", "/api/manufacturing"), i = d.next[plan], now = d.plans.find((p: Any) => p.id === plan).steps[i]; if (now !== name) throw new Error(`${number}: the next step is ${now}, not ${name}`);
      await ok(route, who, "/api/manufacturing", "POST", { action: "step", planId: plan, stepIndex: i, outcome: name === "hardware" ? "na" : "pass", notes: "Checked against the approved sample", reference: "Approved sample", checkResults: name === "hardware" ? [] : (stageTopics[name] || []).map(() => "pass") });
    };
    const begin = async (stage: string, extra: object = {}) => (await ok(startInspection, "inspector", "/api/qc/inspections", "POST", { stage, orderId: order, orderItemId: line, ...extra })).inspection.id as string;
    const inspect = async (id: string, bad: { piece: number; action: string; text: string }[] = []) => {
      const { inspection: i } = await ok(readInspection, "inspector", `/api/qc/inspections/${id}`, "GET", undefined, id), scrap = bad.filter((b) => b.action === "scrap_reject").length;
      const send = async (pieceNumber: number, evidenceType: string, note: string, mark = "") => ok(upload, "inspector", "/api/qc/evidence/upload", "POST", { inspectionId: id, pieceNumber, evidenceType, originalImageBase64: await picture(art, note, mark) });
      await send(1, "inspection_photo", "Sample photo, piece 1"); for (const b of bad) await send(b.piece, "defect_photo", `Sample defect, piece ${b.piece}`, '<circle cx="470" cy="250" r="46" fill="none" stroke="#c0271d" stroke-width="9"/>');
      await ok(saveInspection, "inspector", `/api/qc/inspections/${id}`, "PATCH", { items: i.items.map((x: Any, n: number) => ({ id: x.id, result: "pass", reviewed: true, measuredValue: x.item_type === "measurement" ? Number(x.nominal_value) + (n % 3 - 1) * 0.5 : null })), defects: bad.map((b) => ({ pieceNumber: b.piece, defectCode: "STD-FINISH", defectCategory: "Finish", severity: "major", description: b.text, actionRecommended: b.action })), acceptedQuantity: i.inspected_quantity - bad.length, reworkQuantity: bad.length - scrap, rejectedQuantity: scrap, submit: true }, id);
    };
    const sign = (id: string, decision: string) => ok(approve, "senior", `/api/qc/inspections/${id}/approve`, "POST", { decision, notes: "Reviewed", password: SENIOR.password, packagingVerified: true, labelingVerified: true, customerRequirementsVerified: true }, id);
    const ready = async () => { await step("senior", "hardware"); await step("inspector", "assembly_fit"); await step("senior", "assembly_verify"); };
    const inline = async () => { await ready(); const id = await begin("inline"); await inspect(id); await sign(id, "approved"); };
    const made = (quantity: number) => ok(logProduction, "supervisor", "/api/production", "POST", { orderItemId: line, date: day(0), quantity, notes: null });
    const midline = async (sample: number, progress: number) => { await step("inspector", "sanding"); await step("inspector", "polishing"); const id = await begin("midline", { samplingRuleType: "manual", samplingReason: "Part of the order is made", inspectedQuantity: sample, productionProgressPct: progress }); await inspect(id); return id; };
    return { order, line, step, begin, inspect, sign, ready, inline, made, midline };
  };
  const say = (text: string) => console.log(`  ${text}`);

  const a = await start("SAMPLE-101", "NH-CH-01", 20, 0, 12); await a.inline(); await a.made(20); await a.sign(await a.midline(5, 100), "approved");
  const final = await a.begin("final", { inspectedQuantity: 20 }); await a.inspect(final, [{ piece: 5, action: "scrap_reject", text: "Crack through the back leg" }]);
  const clearanceId = (await a.sign(final, "approved")).dispatchClearanceId; await a.step("senior", "packing");
  await ok(ship, "supervisor", "/api/dispatch/shipments", "POST", { clearanceId, quantityShipped: 12, carrierName: "Sample Freight", destinationAddress: "Hamburg, Germany" }); say("SAMPLE-101 chair: 12 of 20 shipped, one piece rejected");
  const b = await start("SAMPLE-102", "NH-ST-02", 30, 1, 16, "rush"); await b.ready(); await b.inspect(await b.begin("inline")); say("SAMPLE-102 side table: inline waits for Senior QA's signature");
  const c = await start("SAMPLE-103", "NH-CB-03", 12, 0, 20); await c.ready(); const ci = await c.begin("inline"); await c.inspect(ci, [{ piece: 2, action: "rework", text: "Uneven polish beside the brass inlay" }]);
  const rework = (await c.sign(ci, "rework_required")).createdReworkIds[0]; await ok(repair, "senior", `/api/qc/rework/${rework}`, "PATCH", { assignedToUserId: ids.supervisor, targetCompletionDate: day(2) }, rework); await ok(repair, "supervisor", `/api/qc/rework/${rework}`, "PATCH", { status: "in_progress" }, rework); say("SAMPLE-103 cabinet: one piece is with the supervisor for repair");
  const d = await start("SAMPLE-104", "NH-MF-04", 50, 1, 24); await d.ready(); say("SAMPLE-104 mirror frame: ready for the inspector to start inline");
  const e = await start("SAMPLE-105", "NH-BS-05", 16, 0, 28); await e.inline(); await e.made(8); await e.midline(4, 50); say("SAMPLE-105 bookshelf: midline waits for Senior QA's signature");

  const complaint = async (title: string, description: string) => (await ok(addComplaint, "inspector", "/api/complaints", "POST", { title, description, sku: "NH-CH-01", order: "SAMPLE-101", defectCode: "STD-FINISH", photos: [await picture(products["NH-CH-01"].art, "Sample complaint photo", '<circle cx="400" cy="310" r="46" fill="none" stroke="#c0271d" stroke-width="9"/>')] })).complaint.id;
  await complaint("Seat polish is patchy", "Sample: customer reports a dull patch on two seats."); const known = await complaint("Loose back rest", "Sample: one back rest moves when pushed.");
  for (const status of ["under_review", "verified"]) await ok(moveComplaint, "senior", "/api/complaints", "PATCH", { id: known, status });
  await ok(moveComplaint, "senior", "/api/complaints", "PATCH", { id: known, status: "assigned", ownerId: ids.supervisor, departmentId: department, dueDate: day(5) }); say("Two complaints: one new, one given to the supervisor");
  await adminPool.query("DELETE FROM sessions WHERE id=ANY($1)", [Object.values(sessions)]).catch(() => {});
  console.log("Done. The practice company is ready.");
}
main().then(() => process.exit(0), (e) => { console.error(`Stopped: ${e instanceof Error ? e.message : e}`); process.exit(1); });
