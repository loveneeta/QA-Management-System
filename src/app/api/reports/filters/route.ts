import { NextRequest } from "next/server";
import { handle } from "@/lib/api/handler";

/** The choices for the report filters: only what this company really has. */
export const GET = (req: NextRequest) => handle(req, ["reports:view_all", "reports:read_all"], async (c, me) => {
  const list = async (sql: string) => (await c.query(sql, [me.tenantId])).rows;
  return { body: {
    customers: await list("SELECT id,name FROM customers WHERE tenant_id=$1 ORDER BY name LIMIT 2000"),
    categories: await list("SELECT id,name FROM product_categories WHERE tenant_id=$1 ORDER BY name LIMIT 2000"),
    inspectors: await list("SELECT u.id,u.full_name AS name FROM users u WHERE EXISTS (SELECT 1 FROM qc_inspections i WHERE i.tenant_id=$1 AND i.inspector_id=u.id) ORDER BY u.full_name LIMIT 2000"),
    defects: await list("SELECT DISTINCT defect_category AS id,defect_category AS name FROM qc_defects WHERE tenant_id=$1 ORDER BY 1 LIMIT 500"),
  } };
});
