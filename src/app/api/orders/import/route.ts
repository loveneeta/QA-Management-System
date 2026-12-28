import { NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { z } from "zod";
import { handle, Refused, type Caller } from "@/lib/api/handler";
import { recordAuditEvent } from "@/lib/audit";
import { byHeading, excelDate, readExcel } from "@/lib/excel/read";
import { templateResponse } from "@/lib/excel/template";
import { stageTaskRoles } from "@/lib/manufacturing";
import { createOrder, createOrderSchema, OrderError, scheduledStages } from "@/lib/orders/create";

export const dynamic = "force-dynamic";
type Stage = (typeof scheduledStages)[number];
const MAX_LINES = 500, COLUMNS = { order: "Order number", customer: "Customer", product: "Item number", quantity: "Quantity", due: "Dispatch date", priority: "Priority", start: "Starts from", lot: "Lot size", batch: "Batch number", sales: "Sales order number", begin: "Production starts", notes: "Notes",
  assembly_fit: "Assembly date", polishing: "Polishing date", packing: "Packing date", assembly_fit_by: "Assembly checked by", polishing_by: "Polishing checked by", packing_by: "Packing checked by", dispatch_by: "Dispatched by" };
const STAGE: Record<Stage, string> = { assembly_fit: "assembly", polishing: "polishing", packing: "packing", dispatch: "dispatch" }, START: Record<string, "raw_material" | "component" | "assembly"> = { "raw material": "raw_material", components: "component", component: "component", assembly: "assembly" };
const same = (v: unknown) => String(v ?? "").trim().toLowerCase(), chosen = z.object(Object.fromEntries(scheduledStages.map((s) => [s, z.string().uuid().optional()])) as Record<Stage, z.ZodOptional<z.ZodString>>);
type Person = { id: string; name: string; email: string; role: string };
type Row = { row: number; key: string; title: string; detail: string; status: "ready" | "skip" | "error"; note?: string; id?: string };

const team = async (c: PoolClient, tenantId: string): Promise<Person[]> => (await c.query("SELECT u.id,u.full_name name,u.email,m.role_id role FROM tenant_memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=$1 AND m.status='active' AND u.status='active' ORDER BY u.full_name", [tenantId])).rows;
const json = (v: unknown): unknown => { try { return JSON.parse(String(v || "{}")); } catch { return {}; } };
const nice = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export const GET = (req: NextRequest) => handle(req, ["orders:manage"], async (c, me) => {
  const customers = (await c.query("SELECT name FROM customers WHERE tenant_id=$1 AND status='active' ORDER BY name LIMIT 2000", [me.tenantId])).rows.map((x) => x.name as string), products = (await c.query("SELECT sku FROM products WHERE tenant_id=$1 AND status='active' ORDER BY updated_at DESC LIMIT 5000", [me.tenantId])).rows.map((x) => x.sku as string);
  const people = (await team(c, me.tenantId)).filter((p) => scheduledStages.some((s) => stageTaskRoles[s].includes(p.role))).map((p) => p.name), by = (title: string, what: string) => ({ title, width: 24, list: "People", note: `Who ${what}. If you leave it empty, you choose one person for all orders when you import.` });
  return templateResponse({ sheet: "Orders", file: "orders-import.xlsx", example: ["PO-1001", customers[0] || "Oakline Interiors", products[0] || "56100", 50, "28/02/2027", "Standard", "Raw material"], lists: { Customers: customers, Products: products, Priority: ["Standard", "Rush", "Urgent"], "Starts from": ["Raw material", "Components", "Assembly"], People: [...new Set(people)] },
    columns: [{ title: COLUMNS.order, width: 18, needed: true, text: true, note: "For an order with several products, use one row for each product and repeat the order number." }, { title: COLUMNS.customer, width: 30, needed: true, list: "Customers", note: "The name or code of a customer you have already added." }, { title: COLUMNS.product, width: 16, needed: true, text: true, list: "Products", note: "The product's item number (SKU)." },
      { title: COLUMNS.quantity, width: 11, needed: true, note: "Number of pieces." }, { title: COLUMNS.due, width: 15, needed: true, date: true, note: "Day, month, year." }, { title: COLUMNS.priority, width: 12, list: "Priority", note: "Standard if you leave it empty." }, { title: COLUMNS.start, width: 16, list: "Starts from", note: "Where your own work begins. Raw material if you leave it empty." },
      { title: COLUMNS.lot, width: 10, note: "Splits a big quantity into lots of this many pieces." }, { title: COLUMNS.batch, width: 16, text: true, note: "Your own batch number." }, { title: COLUMNS.sales, width: 20, text: true, note: "Your sales order number." }, { title: COLUMNS.begin, width: 17, date: true, note: "When production starts." }, { title: COLUMNS.notes, width: 30, note: "Anything the team should know." },
      ...(["assembly_fit", "polishing", "packing"] as const).map((s) => ({ title: COLUMNS[s], width: 15, date: true, note: "If you leave it empty, the app plans a date before dispatch and shows it in the preview." })), by(COLUMNS.assembly_fit_by, "checks assembly"), by(COLUMNS.polishing_by, "checks polishing"), by(COLUMNS.packing_by, "checks packing"), by(COLUMNS.dispatch_by, "sends the goods")],
    hints: ["Orders made by a supplier are not added from Excel. Use New Order for those."] });
});

/** Shares the days before dispatch between the stages that have no date of their own. */
function plan(given: Partial<Record<Stage, string>>, from: string, due: string): Record<Stage, string> {
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 864e5, text = (n: number) => new Date(n * 864e5).toISOString().slice(0, 10), a = Math.min(day(from), day(due)), z1 = day(due), days = z1 - a, share = { assembly_fit: 0.4, polishing: 0.7, packing: 0.9 };
  let last = given.assembly_fit ? 0 : a; const out = { dispatch: due } as Record<Stage, string>;
  for (const s of ["assembly_fit", "polishing", "packing"] as const) {
    const later = (["polishing", "packing"] as const).filter((x) => x !== s && scheduledStages.indexOf(x) > scheduledStages.indexOf(s)).map((x) => given[x]).filter(Boolean).map((x) => day(x!)), most = Math.min(z1, ...later);
    const n = given[s] ? day(given[s]!) : Math.max(last, Math.min(most, a + Math.floor(days * share[s]))); out[s] = text(n); last = n;
  }
  return out;
}

export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null), commit = form?.get("commit") === "true", picks = chosen.safeParse(json(form?.get("people")));
  let caller: Caller | null = null; const created: { id: string; number: string; lines: number; priority: string }[] = [];
  const response = await handle(req, ["orders:manage"], async (c, me) => {
    caller = me; const file = await readExcel(form?.get("file")); if ("problem" in file) throw new Refused(file.problem);
    const { lines, missing } = byHeading(file.rows, COLUMNS, ["order", "customer", "product", "quantity", "due"]); if (!lines) throw new Refused(`These columns are missing: ${missing!.join(", ")}. Use the template from this screen.`);
    if (!lines.length) throw new Refused("The sheet is empty."); if (lines.length > MAX_LINES) throw new Refused(`Import at most ${MAX_LINES} rows at once.`);
    const people = await team(c, me.tenantId), able = (s: Stage) => people.filter((p) => stageTaskRoles[s].includes(p.role)), customers = (await c.query("SELECT id,name,code,status FROM customers WHERE tenant_id=$1", [me.tenantId])).rows;
    const products = new Map((await c.query("SELECT id,sku,name,status FROM products WHERE tenant_id=$1 AND upper(sku)=ANY($2::text[])", [me.tenantId, lines.map((l) => l.get("product").toUpperCase())])).rows.map((p) => [String(p.sku).toUpperCase(), p]));
    const taken = new Set((await c.query("SELECT upper(order_number) n FROM production_orders WHERE tenant_id=$1 AND upper(order_number)=ANY($2::text[])", [me.tenantId, lines.map((l) => l.get("order").toUpperCase())])).rows.map((o) => o.n as string)), today = (await c.query("SELECT current_date::text d")).rows[0].d as string;
    const defaults = Object.fromEntries(scheduledStages.map((s) => { const list = able(s), pick = picks.success ? picks.data[s] : undefined; return [s, list.find((p) => p.id === pick)?.id ?? (list.length === 1 ? list[0].id : undefined)]; })) as Partial<Record<Stage, string>>, asked = new Set<Stage>();
    const groups = new Map<string, typeof lines>(); lines.forEach((l) => { const k = l.get("order").toUpperCase() || `row ${l.row}`; groups.set(k, [...(groups.get(k) || []), l]); });
    const rows: Row[] = [];
    await c.query("SAVEPOINT everything");
    for (const [key, group] of groups) {
      const errors: string[] = [], notes: string[] = [], at = (l: (typeof group)[number]) => (group.length > 1 ? `Row ${l.row}: ` : "");
      /** Details of the whole order may be on any of its rows, but must not disagree. */
      const shared = (k: keyof typeof COLUMNS) => { const all = [...new Set(group.map((l) => l.get(k)).filter(Boolean))]; if (new Set(all.map(same)).size > 1) errors.push(`${COLUMNS[k]} is different on its rows`); return all[0] || ""; };
      const date = (k: keyof typeof COLUMNS) => { const v = shared(k); if (!v) return undefined; const d = excelDate(v, file.date1904); if (!d) errors.push(`${COLUMNS[k]} is not a date. Write it like 28/02/2027`); return d || undefined; };
      const customer = shared("customer"), found = customers.filter((x) => same(x.name) === same(customer) || same(x.code) === same(customer)), due = date("due"), begin = date("begin"), priority = same(shared("priority")) || "standard", start = START[same(shared("start")) || "raw material"];
      if (!group[0].get("order")) errors.push("The order number is missing"); if (!customer) errors.push("The customer is missing"); else if (!found.length) errors.push(`There is no customer called "${customer.slice(0, 60)}". Add them under Customers first`); else if (found.length > 1) errors.push(`More than one customer is called "${customer.slice(0, 60)}". Use the code`); else if (found[0].status !== "active") errors.push(`${found[0].name} is not in use. Switch them on under Customers first`);
      if (!shared("due")) errors.push("The dispatch date is missing"); if (!["standard", "rush", "urgent"].includes(priority)) errors.push("Priority must be Standard, Rush or Urgent"); if (!start) errors.push("Starts from must be Raw material, Components or Assembly");
      const items = group.map((l) => {
        const sku = l.get("product"), p = products.get(sku.toUpperCase()), quantity = Number(l.get("quantity")), lot = l.get("lot") ? Number(l.get("lot")) : undefined;
        if (!sku) errors.push(`${at(l)}The item number is missing`); else if (!p) errors.push(`${at(l)}There is no product ${sku.slice(0, 40)}`); if (!Number.isInteger(quantity) || quantity < 1) errors.push(`${at(l)}Quantity must be a whole number`); if (lot !== undefined && (!Number.isInteger(lot) || lot < 1)) errors.push(`${at(l)}Lot size must be a whole number`);
        return { productId: p?.id as string, name: p?.name as string, orderedQuantity: quantity, lotSize: lot, batchNumber: l.get("batch") || undefined, routing: { sourcing: "in_house" as const, entryStage: start, finishInHouse: false } };
      });
      const given: Partial<Record<Stage, string>> = { assembly_fit: date("assembly_fit"), polishing: date("polishing"), packing: date("packing") }, who = {} as Record<Stage, string>;
      for (const s of scheduledStages) {
        const v = shared(`${s}_by`); if (!v) { asked.add(s); if (defaults[s]) who[s] = defaults[s]!; else errors.push(able(s).length ? `Choose who does ${STAGE[s]}` : `Nobody in your team can do ${STAGE[s]}`); continue; }
        const match = people.filter((p) => same(p.name) === same(v) || same(p.email) === same(v)), fit = match.filter((p) => stageTaskRoles[s].includes(p.role));
        if (!match.length) errors.push(`There is nobody called "${v.slice(0, 60)}"`); else if (!fit.length) errors.push(`${v.slice(0, 60)} cannot do ${STAGE[s]} in their role`); else if (fit.length > 1) errors.push(`More than one person is called "${v.slice(0, 60)}". Use the email`); else who[s] = fit[0].id;
      }
      const row: Row = { row: group[0].row, key: group[0].get("order") || "No number", title: found[0]?.name || customer, detail: items.map((i) => `${Number.isFinite(i.orderedQuantity) ? i.orderedQuantity.toLocaleString("en-IN") : "?"} × ${i.name || "?"}`).join(", ").slice(0, 300), status: "ready" }; rows.push(row);
      if (taken.has(key)) { row.status = "skip"; row.note = "This order number already exists"; continue; }
      if (!errors.length && due) {
        const stageDates = plan(given, begin && begin > today ? begin : today, due); if (due < today) notes.push("The dispatch date has already passed");
        if (!given.assembly_fit || !given.polishing || !given.packing) notes.push(`Planned: assembly ${nice(stageDates.assembly_fit)}, polishing ${nice(stageDates.polishing)}, packing ${nice(stageDates.packing)}`);
        const parsed = createOrderSchema.safeParse({ customerId: found[0].id, orderNumber: key, targetDispatchDate: due, priority, notes: shared("notes") || undefined, salesOrderNumber: shared("sales") || undefined, productionStartDate: begin, stageDates, stageAssignees: who, items: items.map(({ name: _name, ...i }) => i) });
        if (!parsed.success) errors.push(...new Set(parsed.error.issues.map((i) => (i.code === "custom" ? i.message.replace(/\.$/, "") : `Check ${String(i.path[0])}`))));
        else {
          await c.query("SAVEPOINT one");
          try { const o = await createOrder(c, me, parsed.data); created.push({ id: o.id, number: o.order_number, lines: o.items.length, priority }); row.id = o.id; }
          catch (e) { if (!(e instanceof OrderError)) throw e; await c.query("ROLLBACK TO SAVEPOINT one"); errors.push(e.message.replace(/\.$/, "")); }
        }
      }
      if (errors.length) { row.status = "error"; row.note = [...new Set(errors)].join(". "); } else if (notes.length) row.note = notes.join(". ");
    }
    // The preview really creates the orders and then takes them back, so it finds exactly what the import would.
    if (!commit || rows.some((r) => r.status === "error")) { await c.query("ROLLBACK TO SAVEPOINT everything"); created.length = 0; rows.forEach((r) => { delete r.id; }); }
    const count = (s: string) => rows.filter((r) => r.status === s).length;
    return { body: { rows, saved: created.length, counts: { ready: count("ready"), skip: count("skip"), errors: count("error") }, choose: [...asked].map((s) => ({ stage: s, label: COLUMNS[`${s}_by`], value: defaults[s] || "", people: able(s).map((p) => ({ id: p.id, name: p.name })) })) } };
  });
  if (response.ok && caller) for (const o of created) await recordAuditEvent({ tenantId: (caller as Caller).tenantId, userId: (caller as Caller).userId, actorRole: (caller as Caller).roleId, action: "ORDER_CREATED", entityType: "production_order", entityId: o.id, changes: { orderNumber: o.number, priority: o.priority, itemCount: o.lines, from: "Excel" } });
  return response;
}
