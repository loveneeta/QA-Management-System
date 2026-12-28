import { NextRequest, NextResponse } from "next/server";
import { handle, isId, Refused } from "@/lib/api/handler";
import { readLogo } from "@/lib/company/logo";
import { shipmentPdf, type Carton } from "@/lib/dispatch/paper";

/** ?type=packing for the packing list, otherwise the delivery note. */
export const GET = async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => { const { id } = await params; return handle(req, ["dispatch:read"], async (c, me) => {
  const s = isId(id) && (await c.query(`SELECT s.*,to_jsonb(s)->'packing' pack,d.clearance_number,o.order_number,p.name product_name,p.sku,i.batch_number,cu.name customer_name,cu.address customer_address,cu.phone customer_phone,co.name company_name,co.address company_address,co.phone company_phone,co.email company_email
    FROM qc_dispatch_shipments s JOIN qc_dispatch_clearances d ON d.id=s.clearance_id AND d.tenant_id=s.tenant_id JOIN production_orders o ON o.id=d.order_id JOIN production_order_items i ON i.id=d.order_item_id JOIN products p ON p.id=d.product_id JOIN companies co ON co.id=s.tenant_id LEFT JOIN customers cu ON cu.id=o.customer_id
    WHERE s.tenant_id=$1 AND s.id=$2`, [me.tenantId, id])).rows[0];
  if (!s) throw new Refused("Shipment not found.", 404);
  const kind = req.nextUrl.searchParams.get("type") === "packing" ? "packing" : "delivery", pack = (s.pack || {}) as { cartons?: Carton[]; vehicle?: string; driver?: string };
  const bytes = await shipmentPdf({ kind, number: s.shipment_number, date: new Date(s.dispatched_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: process.env.REPORT_TIME_ZONE || "Asia/Kolkata" }), logo: await readLogo(me.tenantId),
    company: { name: s.company_name, address: s.company_address, phone: s.company_phone, email: s.company_email }, to: { name: s.customer_name, address: s.destination_address || s.customer_address, phone: s.customer_phone }, order: s.order_number, customerNotes: s.notes, carrier: s.carrier_name, waybill: s.waybill_or_tracking, vehicle: pack.vehicle || null, driver: pack.driver || null,
    item: { name: s.product_name, sku: s.sku, batch: s.batch_number, quantity: s.quantity_shipped, clearance: s.clearance_number }, cartons: pack.cartons || [] });
  return new NextResponse(new Uint8Array(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${s.shipment_number}-${kind}.pdf"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}); };
