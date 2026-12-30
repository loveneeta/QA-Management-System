import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { adminPool, withTenantContext } from '@/db';
import { clearExpired } from '@/lib/housekeeping';
import { scanQualityAlerts } from '@/lib/quality/alerts';

export async function GET(req:NextRequest) {
  const secret=process.env.CRON_SECRET;
  const supplied=req.headers.get('authorization')||'';
  const expected=secret?`Bearer ${secret}`:'';
  const digest=(v:string)=>crypto.createHash('sha256').update(v).digest();
  if(!secret || !crypto.timingSafeEqual(digest(supplied),digest(expected)))
    return NextResponse.json({error:'Unauthorized'},{status:401});
  const tenants=await adminPool.query('SELECT id FROM companies');
  let overdue=0,recurrence=0;
  for(const t of tenants.rows) {
    const result=await withTenantContext({tenantId:t.id,isSuperAdmin:true},c=>scanQualityAlerts(c,t.id));
    overdue+=result.overdue; recurrence+=result.recurrence;
  }
  const cleared=await clearExpired();
  return NextResponse.json({cleared,tenants:tenants.rowCount,overdue,recurrence});
}
