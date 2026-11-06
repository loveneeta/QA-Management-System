import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";

export async function GET(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const stage = searchParams.get("stage") || "inline";
  const categoryId = searchParams.get("categoryId");

  const checklists = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      let query = `
        SELECT id, category_id, product_id, stage, title, items, created_at
        FROM qc_checklists
        WHERE tenant_id = $1 AND stage = $2
      `;
      const params: unknown[] = [session.user.tenantId, stage];

      if (categoryId) {
        query += ` AND (category_id = $3 OR category_id IS NULL)`;
        params.push(categoryId);
      }

      query += ` ORDER BY created_at DESC`;

      const res = await client.query(query, params);
      return res.rows;
    }
  );

  return NextResponse.json({ success: true, checklists });
}
