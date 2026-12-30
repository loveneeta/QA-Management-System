import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenantContext } from "@/db";
import { recordAuditEvent } from "@/lib/audit";
import { hasPermission } from "@/lib/auth/roles";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { operationsReady } from "@/lib/operations/ready";

const words = (max: number) => z.string().trim().max(max).nullable().optional();
const cartons = z.object({ cartons: z.number().int().min(1).max(100000), perCarton: z.number().int().min(1).max(100000), grossKg: z.number().min(0).max(100000).nullable().optional(), size: z.string().trim().max(60).nullable().optional() }).strict();
const input = z.object({ carrierName: z.string().trim().min(1).max(200).optional(), waybillOrTracking: words(200), destinationAddress: words(1000), notes: words(2000), vehicle: words(60), driver: words(120), packing: z.array(cartons).max(50).optional() }).strict();
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** Corrects the papers of a shipment. The quantity cannot change, because the pieces have left. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return reply({ error: "Unauthorized" }, 401);
  const { tenantId, userId, roleId, isSuperAdmin } = session.user;
  if (!isSuperAdmin && !hasPermission(roleId, "dispatch:ship")) return reply({ error: "Your role cannot change shipments." }, 403);
  const v = input.safeParse(await req.json().catch(() => null));
  if (!z.string().uuid().safeParse(id).success || !v.success) return reply({ error: "Check the shipment details." }, 400);
  const d = v.data;
  const result = await withTenantContext({ tenantId, userId, isSuperAdmin }, async (c) => {
    const old = (await c.query("SELECT * FROM qc_dispatch_shipments WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, id])).rows[0];
    if (!old) return { error: "Shipment not found.", status: 404 };
    if (d.packing !== undefined || d.vehicle !== undefined || d.driver !== undefined) {
      if (!(await operationsReady(c))) return { error: "Carton details need the database update first.", status: 409 };
      const packed = (d.packing || []).reduce((n, p) => n + p.cartons * p.perCarton, 0);
      if (d.packing?.length && packed !== old.quantity_shipped) return { error: `The cartons add up to ${packed} pieces, but this shipment has ${old.quantity_shipped}.`, status: 400 };
      const packing = { ...(old.packing || {}), ...(d.packing !== undefined ? { cartons: d.packing } : {}), ...(d.vehicle !== undefined ? { vehicle: d.vehicle } : {}), ...(d.driver !== undefined ? { driver: d.driver } : {}) };
      await c.query("UPDATE qc_dispatch_shipments SET packing=$3::jsonb WHERE tenant_id=$1 AND id=$2", [tenantId, id, JSON.stringify(packing)]);
    }
    const keep = <K extends keyof typeof d>(k: K, before: string | null) => (d[k] === undefined ? before : (d[k] as string | null) || null);
    await c.query("UPDATE qc_dispatch_shipments SET carrier_name=$3,waybill_or_tracking=$4,destination_address=$5,notes=$6 WHERE tenant_id=$1 AND id=$2",
      [tenantId, id, d.carrierName ?? old.carrier_name, keep("waybillOrTracking", old.waybill_or_tracking), keep("destinationAddress", old.destination_address), keep("notes", old.notes)]);
    return { number: old.shipment_number as string };
  });
  if (!("number" in result)) return reply({ error: result.error }, result.status);
  await recordAuditEvent({ tenantId, userId, actorRole: roleId, action: "DISPATCH_SHIPMENT_UPDATED", entityType: "qc_dispatch_shipments", entityId: id, changes: { shipmentNumber: result.number, ...d } });
  return reply({ success: true });
}
