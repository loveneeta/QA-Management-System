import { siteUrl } from "@/lib/site-url";
import { NextRequest, NextResponse } from "next/server";
import { handle, isId, Refused } from "@/lib/api/handler";
import { labelsPdf } from "@/lib/dispatch/paper";

/** One sticker per order line or lot. ?line= prints a single one. */
export const GET = async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => { const { id } = await params, only = req.nextUrl.searchParams.get("line"); return handle(req, ["orders:read"], async (c, me) => {
  if (!isId(id) || (only && !isId(only))) throw new Refused("Order not found.", 404);
  const rows = (await c.query(`SELECT i.id,i.batch_number,i.ordered_quantity,o.order_number,((o.target_dispatch_date+interval '12 hours') AT TIME ZONE 'UTC')::date::text due,p.name,p.sku,co.name company FROM production_order_items i JOIN production_orders o ON o.id=i.order_id AND o.tenant_id=i.tenant_id JOIN products p ON p.id=i.product_id AND p.tenant_id=i.tenant_id JOIN companies co ON co.id=i.tenant_id
    WHERE i.tenant_id=$1 AND i.order_id=$2 AND ($3::uuid IS NULL OR i.id=$3) ORDER BY i.created_at,i.batch_number NULLS FIRST,i.id LIMIT 500`, [me.tenantId, id, only])).rows;
  if (!rows.length) throw new Refused("Order not found.", 404);
  const base = siteUrl(req);
  const bytes = await labelsPdf(rows[0].company, rows.map((r) => ({ url: new URL(`/scan/${r.id}`, base).toString(), product: r.name, sku: r.sku, order: r.order_number, batch: r.batch_number, quantity: r.ordered_quantity, due: r.due })));
  return new NextResponse(new Uint8Array(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${String(rows[0].order_number).replace(/[^\w-]+/g, "_")}-labels.pdf"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}); };
