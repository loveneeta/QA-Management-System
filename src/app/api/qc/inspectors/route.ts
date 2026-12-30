import { NextRequest } from "next/server";
import { handle } from "@/lib/api/handler";
import { INSPECTOR_ROLES } from "@/lib/qc/inspectors";

/** The people a manager can give an inspection to, with how many each already has open. */
export const GET = (req: NextRequest) => handle(req, ["qc:create"], async (c, me) => ({ body: { me: me.userId, inspectors: (await c.query(
  `SELECT u.id,u.full_name,(SELECT count(*)::int FROM qc_inspections i WHERE i.tenant_id=$1 AND i.inspector_id=u.id AND i.status IN ('draft','assigned','in_progress')) open
   FROM tenant_memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=$1 AND m.status='active' AND u.status='active' AND m.role_id=ANY($2::text[]) ORDER BY u.full_name LIMIT 500`, [me.tenantId, INSPECTOR_ROLES])).rows } }));
