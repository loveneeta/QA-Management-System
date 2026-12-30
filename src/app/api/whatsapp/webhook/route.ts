import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { adminPool, withTenantContext } from '@/db';

function equal(a:string,b:string) {
  return crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(),crypto.createHash('sha256').update(b).digest());
}
export async function GET(req:NextRequest) {
  const p=req.nextUrl.searchParams, token=process.env.WHATSAPP_VERIFY_TOKEN;
  if(token && p.get('hub.mode')==='subscribe' && equal(p.get('hub.verify_token')||'',token))
    return new NextResponse(p.get('hub.challenge')||'',{status:200});
  return new NextResponse('Forbidden',{status:403});
}
export async function POST(req:NextRequest) {
  const secret=process.env.WHATSAPP_APP_SECRET;
  if(!secret)return NextResponse.json({error:'Webhook unavailable'},{status:503});
  if(Number(req.headers.get('content-length')||0)>1024*1024)return new NextResponse('Too large',{status:413});
  const raw=Buffer.from(await req.arrayBuffer());
  if(raw.length>1024*1024)return new NextResponse('Too large',{status:413});
  const signature='sha256='+crypto.createHmac('sha256',secret).update(raw).digest('hex');
  if(!equal(req.headers.get('x-hub-signature-256')||'',signature))return new NextResponse('Forbidden',{status:403});
  let payload;
  try {payload=JSON.parse(raw.toString('utf8'));}catch{return new NextResponse('Invalid JSON',{status:400});}
  if(payload?.object!=='whatsapp_business_account')return NextResponse.json({ok:true});
  if(payload.entry!==undefined&&!Array.isArray(payload.entry))return new NextResponse('Invalid payload',{status:400});
  try {
    for(const entry of payload.entry||[]) {
      if(entry?.changes!==undefined&&!Array.isArray(entry.changes))continue;
      for(const change of entry?.changes||[]) {
      const v=change.value, phone=String(v?.metadata?.phone_number_id||'');
      if(!/^\d{5,30}$/.test(phone))continue;
      const channel=(await adminPool.query('SELECT tenant_id FROM whatsapp_channels WHERE phone_number_id=$1 AND enabled=true',[phone])).rows[0];
      if(!channel || channel.tenant_id!==process.env.WHATSAPP_TENANT_ID)continue;
      for(const m of v.messages||[]) {
        if(typeof m.id!=='string'||!/^\d{7,20}$/.test(m.from||'')||!['text','image'].includes(m.type))continue;
        await withTenantContext({tenantId:channel.tenant_id},c=>c.query(
          `INSERT INTO whatsapp_messages(tenant_id,provider_message_id,phone_number_id,sender,message_type,text_body,media_id)
           VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(provider_message_id) DO NOTHING`,
          [channel.tenant_id,m.id.slice(0,300),phone,m.from,m.type,
            m.type==='text'?String(m.text?.body||'').slice(0,5000):null,
            m.type==='image'?String(m.image?.id||'').slice(0,100):null]));
      }
      }
    }
    return NextResponse.json({ok:true});
  } catch(e) {console.error('WhatsApp enqueue failed',e);return NextResponse.json({error:'Queue unavailable'},{status:503});}
}
