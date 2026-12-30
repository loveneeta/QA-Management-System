import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { withTenantContext } from "@/db";
import { checklistInput } from "@/lib/qc/checklist";
import { recordAuditEvent } from "@/lib/audit";

async function session(req: NextRequest) {
  return getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
}
export async function GET(req: NextRequest) {
  const s = await session(req);
  if (!s?.user.tenantId) return NextResponse.json({error:"Unauthorized"},{status:401});
  if (!hasPermission(s.user.roleId,"qc:manage_templates")) return NextResponse.json({error:"Forbidden"},{status:403});
  return withTenantContext({tenantId:s.user.tenantId,userId:s.user.userId,isSuperAdmin:s.user.isSuperAdmin}, async c => {
    const categories = await c.query("SELECT id,name,code FROM product_categories WHERE tenant_id=$1 ORDER BY name",[s.user.tenantId]);
    const products = await c.query(`SELECT id,sku,name,category_id FROM products WHERE tenant_id=$1
      AND id IN (SELECT product_id FROM qc_checklist_versions WHERE tenant_id=$1) ORDER BY name`,[s.user.tenantId]);
    const versions = await c.query("SELECT * FROM qc_checklist_versions WHERE tenant_id=$1 ORDER BY created_at DESC,id DESC",[s.user.tenantId]);
    return NextResponse.json({categories:categories.rows,products:products.rows,versions:versions.rows},
      {headers:{"Cache-Control":"private, no-store"}});
  });
}
export async function POST(req: NextRequest) {
  const s = await session(req);
  if (!s?.user.tenantId) return NextResponse.json({error:"Unauthorized"},{status:401});
  if (!hasPermission(s.user.roleId,"qc:manage_templates")) return NextResponse.json({error:"Forbidden"},{status:403});
  const parsed = checklistInput.safeParse(await req.json().catch(()=>null));
  if (!parsed.success) return NextResponse.json({error:"Check the category, reference and checklist items."},{status:400});
  const v=parsed.data, tenantId=s.user.tenantId, userId=s.user.userId;
  const result=await withTenantContext({tenantId,userId,isSuperAdmin:s.user.isSuperAdmin},async c=>{
    const category=await c.query("SELECT 1 FROM product_categories WHERE tenant_id=$1 AND id=$2",[tenantId,v.categoryId]);
    if (!category.rowCount) return null;
    if (v.productId && !(await c.query("SELECT 1 FROM products WHERE tenant_id=$1 AND id=$2 AND category_id=$3",
      [tenantId,v.productId,v.categoryId])).rowCount) return null;
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[tenantId+":"+v.categoryId+":"+(v.productId||"")+":"+v.stage]);
    return (await c.query(`INSERT INTO qc_checklist_versions(tenant_id,category_id,product_id,stage,version,reference,items,created_by)
      SELECT $1,$2,$3,$4,coalesce(max(version),0)+1,$5,$6::jsonb,$7 FROM qc_checklist_versions
      WHERE tenant_id=$1 AND category_id=$2 AND product_id IS NOT DISTINCT FROM $3::uuid AND stage=$4 RETURNING id,version`,
      [tenantId,v.categoryId,v.productId||null,v.stage,v.reference,JSON.stringify(v.items),userId])).rows[0];
  });
  if (!result) return NextResponse.json({error:"Category or product not found in this company."},{status:404});
  await recordAuditEvent({tenantId,userId,actorRole:s.user.roleId,action:"QC_CHECKLIST_VERSION_CREATED",
    entityType:"qc_checklist",entityId:result.id,changes:{version:result.version}});
  return NextResponse.json(result,{status:201});
}
