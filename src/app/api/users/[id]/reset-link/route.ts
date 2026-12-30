import { siteUrl } from "@/lib/site-url";
import { NextRequest } from "next/server";
import { adminPool } from "@/db";
import { answer, handle, isId, Refused } from "@/lib/api/handler";
import { createPasswordResetToken } from "@/lib/auth/password-reset";

/** A one-hour link an administrator hands to a member who forgot their password. The administrator never sees the password. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; if (!isId(id)) return answer({ error: "Member not found." }, 404);
  return handle(req, ["company:manage_users"], async (client, me) => {
    const member = (await client.query("SELECT role_id FROM tenant_memberships WHERE tenant_id=$1 AND user_id=$2 AND status='active'", [me.tenantId, id])).rows[0];
    if (!member) throw new Refused("Member not found.", 404);
    // An account that also belongs to another company, or runs the platform, is not this administrator's to unlock.
    const elsewhere = (await adminPool.query("SELECT 1 FROM tenant_memberships WHERE user_id=$1 AND status='active' AND (tenant_id<>$2 OR role_id='PLATFORM_SUPER_ADMIN') LIMIT 1", [id, me.tenantId])).rowCount;
    if (elsewhere && !me.isSuperAdmin) throw new Refused("This person also works in another company, so they must reset it by email.", 403);
    const url = new URL("/reset-password", siteUrl(req)); url.hash = await createPasswordResetToken(id);
    return { body: { url: url.toString() }, audit: { action: "USER_RESET_LINK_CREATED", entityType: "user", entityId: id } };
  });
}
