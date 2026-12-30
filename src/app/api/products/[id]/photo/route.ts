import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenantContext } from "@/db";
import { recordAuditEvent } from "@/lib/audit";
import { hasPermission } from "@/lib/auth/roles";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { ComplaintError, validatePhoto } from "@/lib/complaints/service";
import { productPicture, saveProductPhoto } from "@/lib/products/pictures";
import { getTenantFile } from "@/lib/storage";

const uuid = z.string().uuid();
const input = z.union([z.object({ photo: z.string().min(20) }).strict(), z.object({ evidenceId: uuid }).strict()]);
const reply = (error: string, status: number) => NextResponse.json({ error }, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return reply("Unauthorized", 401);
  const { tenantId, userId, roleId, isSuperAdmin } = session.user;
  if (!isSuperAdmin && !hasPermission(roleId, "products:read")) return reply("Forbidden", 403);
  if (!uuid.safeParse(id).success) return reply("Invalid product.", 400);
  const size = req.nextUrl.searchParams.get("size") === "full" ? "full" : "thumb";
  const picture = await withTenantContext({ tenantId, userId, isSuperAdmin }, async (client) =>
    (await client.query("SELECT 1 FROM products WHERE tenant_id=$1 AND id=$2", [tenantId, id])).rowCount ? productPicture(client, tenantId, id, size) : null);
  if (!picture) return reply("No picture yet.", 404);
  // Checked again on every use, so a new picture shows at once, but the bytes are sent only when they changed.
  const etag = `"${crypto.createHash("sha256").update(picture.data).digest("hex").slice(0, 24)}"`;
  const headers = { "Cache-Control": "private, no-cache", ETag: etag, "X-Content-Type-Options": "nosniff", "X-Picture-Source": picture.source };
  if (req.headers.get("if-none-match") === etag) return new NextResponse(null, { status: 304, headers });
  return new NextResponse(new Uint8Array(picture.data), { headers: { ...headers, "Content-Type": picture.type } });
}

/** Set the product picture from an uploaded image, or from a photo already taken during an inspection. */
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return reply("Unauthorized", 401);
  const { tenantId, userId, roleId, isSuperAdmin } = session.user;
  if (!isSuperAdmin && !hasPermission(roleId, "products:manage")) return reply("You cannot change product pictures.", 403);
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!uuid.safeParse(id).success || !parsed.success) return reply("Choose a JPG, PNG or WebP picture.", 400);
  const body = parsed.data;
  try {
    const found = await withTenantContext({ tenantId, userId, isSuperAdmin }, async (client) => ({
      product: (await client.query("SELECT sku FROM products WHERE tenant_id=$1 AND id=$2", [tenantId, id])).rows[0],
      evidence: "evidenceId" in body ? (await client.query(
        `SELECT e.inspection_id,e.original_file_path,e.sha256_original FROM qc_evidence e JOIN qc_inspections i ON i.id=e.inspection_id AND i.tenant_id=e.tenant_id
         WHERE e.tenant_id=$1 AND e.id=$2 AND i.product_id=$3`, [tenantId, body.evidenceId, id])).rows[0] : null }));
    if (!found.product) return reply("Product not found.", 404);
    let photo: Buffer;
    if ("photo" in body) photo = await validatePhoto(body.photo);
    else {
      if (!found.evidence) return reply("That photo does not belong to this product.", 404);
      const file = await getTenantFile({ tenantId, subfolder: `evidence/${found.evidence.inspection_id}`, fileName: String(found.evidence.original_file_path).split("/").pop()! });
      if (!file || file.sha256Checksum !== found.evidence.sha256_original) return reply("The original photo is missing or was changed.", 409);
      photo = file.buffer;
    }
    await saveProductPhoto(tenantId, id, photo);
    await recordAuditEvent({ tenantId, userId, actorRole: roleId, action: "PRODUCT_PHOTO_UPDATED", entityType: "product", entityId: id,
      changes: { sku: found.product.sku, source: "photo" in body ? "upload" : "inspection", evidenceId: "evidenceId" in body ? body.evidenceId : null } });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof ComplaintError) return reply(error.message, error.status);
    console.error("Product photo:", error);
    return reply("The picture was not saved. Try again.", 500);
  }
}
