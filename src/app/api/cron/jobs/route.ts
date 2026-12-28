import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { runReportJobs } from '@/lib/quality/report-jobs';
import { runAlertQueue } from '@/lib/alerts/deliver';
import { runWhatsAppQueue } from '@/lib/whatsapp/worker';
export async function GET(req:NextRequest) {
 const secret=process.env.CRON_SECRET;
 const hash=(s:string)=>crypto.createHash('sha256').update(s).digest();
 if(!secret||!crypto.timingSafeEqual(hash(req.headers.get('authorization')||''),hash('Bearer '+secret)))
   return NextResponse.json({error:'Unauthorized'},{status:401});
 const reports=await runReportJobs();
 const whatsapp=await runWhatsAppQueue();
 const alerts=await runAlertQueue();
 return NextResponse.json({reports,whatsapp,alerts});
}
