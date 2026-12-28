import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { z } from "zod";
import { withTenantContext } from "@/db";
import { recordAuditEvent } from "@/lib/audit";
import { hasPermission } from "@/lib/auth/roles";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { readLogo, saveLogo } from "@/lib/company/logo";

const input = z.object({ image: z.string().max(4_200_000).regex(/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/) }).strict();
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(req: NextRequest) {
  const session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return reply({ error: "Unauthorized" }, 401);
  const logo = await readLogo(session.user.tenantId);
  if (!logo) return reply({ error: "No logo yet." }, 404);
  return new NextResponse(new Uint8Array(logo), { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600", Vary: "Cookie", "X-Content-Type-Options": "nosniff" } });
}

export async function PUT(req: NextRequest) {
  const session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return reply({ error: "Unauthorized" }, 401);
  const { tenantId, userId, roleId, isSuperAdmin } = session.user;
  if (!isSuperAdmin && !hasPermission(roleId, "company:manage_settings")) return reply({ error: "Only a company admin can change the logo." }, 403);
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return reply({ error: "Choose a PNG, JPG or WebP picture up to 3 MB." }, 400);
  const image = Buffer.from(parsed.data.image.split(",")[1], "base64");
  const meta = await sharp(image, { limitInputPixels: 40_000_000 }).metadata().catch(() => null);
  if (!meta?.format || !["png", "jpeg", "webp"].includes(meta.format)) return reply({ error: "This picture could not be read. Use a PNG, JPG or WebP file." }, 400);
  if ((meta.width || 0) < 100 || (meta.height || 0) < 30) return reply({ error: "This logo is too small. Use one at least 100 pixels wide." }, 400);
  let logoUrl: string;
  try { logoUrl = await saveLogo(tenantId, image); }
  catch (error) { console.error("Company logo:", error instanceof Error ? error.message : error); return reply({ error: "The logo could not be stored. Ask your administrator to check file storage." }, 503); }
  await withTenantContext({ tenantId, userId, isSuperAdmin }, (client) => client.query("UPDATE companies SET logo_url=$2,updated_at=now() WHERE id=$1", [tenantId, logoUrl]));
  await recordAuditEvent({ tenantId, userId, actorRole: roleId, action: "COMPANY_LOGO_UPDATED", entityType: "company", entityId: tenantId, changes: { logoUrl } });
  return reply({ success: true, logoUrl });
}
