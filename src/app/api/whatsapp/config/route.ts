import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { withTenantContext, adminPool } from '@/db';
async function actor(req:NextRequest) {
 const t=req.cookies.get(SESSION_COOKIE_NAME)?.value;const s=t?await getSession(t):null;
 return s?.user.tenantId&&['COMPANY_ADMIN','QA_MANAGER'].includes(s.user.roleId)?s.user:null;
}
export async function GET(req:NextRequest) {
 const u=await actor(req);if(!u?.tenantId)return NextResponse.json({error:'Forbidden'},{status:403});
 const r=await withTenantContext({tenantId:u.tenantId,userId:u.userId},c=>c.query(
   'SELECT id,phone_number_id,enabled FROM whatsapp_channels WHERE tenant_id=$1',[u.tenantId]));
 return NextResponse.json({channels:r.rows,configured:process.env.WHATSAPP_TENANT_ID===u.tenantId && !!(process.env.WHATSAPP_APP_SECRET&&process.env.WHATSAPP_VERIFY_TOKEN&&process.env.WHATSAPP_ACCESS_TOKEN&&process.env.WHATSAPP_GRAPH_VERSION)},
  {headers:{'Cache-Control':'private, no-store'}});
}
export async function POST(req:NextRequest) {
 const u=await actor(req);if(!u?.tenantId)return NextResponse.json({error:'Forbidden'},{status:403});
 if(process.env.WHATSAPP_TENANT_ID!==u.tenantId)return NextResponse.json({error:'This tenant is not assigned to the provider configuration.'},{status:403});
 const p=z.object({phoneNumberId:z.string().regex(/^\d{5,30}$/),enabled:z.boolean()}).safeParse(await req.json().catch(()=>null));
 if(!p.success)return NextResponse.json({error:'Invalid phone number ID'},{status:400});
 if(p.data.enabled && !(process.env.WHATSAPP_APP_SECRET&&process.env.WHATSAPP_VERIFY_TOKEN&&process.env.WHATSAPP_ACCESS_TOKEN&&process.env.WHATSAPP_GRAPH_VERSION))
   return NextResponse.json({error:'Configure provider credentials on the server first.'},{status:409});
 // A phone number may belong to only one tenant.
 const existing=await adminPool.query('SELECT tenant_id FROM whatsapp_channels WHERE phone_number_id=$1',[p.data.phoneNumberId]);
 if(existing.rowCount && existing.rows[0].tenant_id!==u.tenantId)return NextResponse.json({error:'Channel unavailable'},{status:409});
 try {
 await withTenantContext({tenantId:u.tenantId,userId:u.userId},c=>c.query(
   `INSERT INTO whatsapp_channels(tenant_id,phone_number_id,enabled) VALUES($1,$2,$3)
    ON CONFLICT(phone_number_id) DO UPDATE SET enabled=excluded.enabled WHERE whatsapp_channels.tenant_id=$1`,
   [u.tenantId,p.data.phoneNumberId,p.data.enabled]));
 return NextResponse.json({success:true});
 } catch {return NextResponse.json({error:'Could not save channel'},{status:400});}
}
