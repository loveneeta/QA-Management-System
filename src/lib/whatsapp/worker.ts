import { adminPool, withTenantContext } from '@/db';
import { createComplaint, validatePhoto } from '@/lib/complaints/service';

type Draft={step:number;order?:string;sku?:string;defectCode?:string;title?:string;description?:string;photo?:string};
const help='Send START to report a quality issue.';
function graph() {
  const version=process.env.WHATSAPP_GRAPH_VERSION, token=process.env.WHATSAPP_ACCESS_TOKEN;
  if(!version||!/^v\d+\.\d+$/.test(version)||!token)throw Error('Provider not configured');
  return {base:'https://graph.facebook.com/'+version,headers:{Authorization:'Bearer '+token}};
}
async function media(id:string) {
  if(!/^\d{5,100}$/.test(id))throw Error('Invalid media ID');
  const {base,headers}=graph();
  const r=await fetch(base+'/'+id,{headers,redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('Media lookup failed');
  const meta=await r.json(); const url=new URL(meta.url);
  if(url.protocol!=='https:' || !(url.hostname==='lookaside.fbsbx.com'||url.hostname.endsWith('.fbcdn.net')))
    throw Error('Unexpected media host');
  const img=await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!img.ok || Number(img.headers.get('content-length')||0)>3*1024*1024)throw Error('Media unavailable or too large');
  const reader=img.body?.getReader();if(!reader)throw Error('Empty media');
  const chunks:Uint8Array[]=[];let size=0;
  while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;
    if(size>3*1024*1024){await reader.cancel();throw Error('Media too large');}chunks.push(part.value);}
  const b=Buffer.concat(chunks), mime=String(meta.mime_type||img.headers.get('content-type')||'').split(';')[0];
  const data='data:'+mime+';base64,'+b.toString('base64');
  await validatePhoto(data);return data;
}
async function send(phone:string,to:string,text:string) {
  const {base,headers}=graph();
  const r=await fetch(base+'/'+phone+'/messages',{method:'POST',headers:{...headers,'Content-Type':'application/json'},
    body:JSON.stringify({messaging_product:'whatsapp',to,type:'text',text:{body:text}}),
    redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('Provider reply failed');
}

async function processOne(tenant:string) {
  return withTenantContext({tenantId:tenant},async c=>{
    const m=(await c.query(`SELECT * FROM whatsapp_messages WHERE tenant_id=$1 AND next_attempt_at<=now()
      AND attempts<8 AND (processing_status IN ('received','failed') OR (processing_status='processed' AND reply_sent_at IS NULL AND reply_text IS NOT NULL))
      ORDER BY received_at,id FOR UPDATE SKIP LOCKED LIMIT 1`,[tenant])).rows[0];
    if(!m)return false;
    // Serialize messages from the same sender.
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[tenant+':'+m.phone_number_id+':'+m.sender]);
    try {
      if(m.processing_status!=='processed') {
        const channel=await c.query('SELECT 1 FROM whatsapp_channels WHERE tenant_id=$1 AND phone_number_id=$2 AND enabled',[tenant,m.phone_number_id]);
        if(!channel.rowCount)throw Error('Channel disabled');
        const users=await c.query(`SELECT u.id,m.role_id,u.email FROM users u JOIN tenant_memberships m ON m.user_id=u.id
          WHERE m.tenant_id=$1 AND m.status='active' AND u.status='active'
          AND regexp_replace(coalesce(u.phone,''),'[^0-9]','','g')=$2`,[tenant,m.sender]);
        let reply=help;
        if(users.rowCount!==1) reply='Your phone is not linked to a unique active employee. Ask your administrator to register it.';
        else {
          const user=users.rows[0];
          await c.query(`INSERT INTO whatsapp_intake_sessions(tenant_id,sender,phone_number_id) VALUES($1,$2,$3)
            ON CONFLICT DO NOTHING`,[tenant,m.sender,m.phone_number_id]);
          const row=(await c.query(`SELECT state FROM whatsapp_intake_sessions WHERE tenant_id=$1 AND sender=$2 AND phone_number_id=$3 FOR UPDATE`,
            [tenant,m.sender,m.phone_number_id])).rows[0];
          let d:Draft=row.state||{step:0};
          const text=String(m.text_body||'').trim(), command=text.toUpperCase();
          if(command==='START'){d={step:1};reply='Enter the production order number.';}
          else if(command==='CANCEL'){d={step:0};reply='Intake cancelled. '+help;}
          else if(d.step===1&&text){d={step:2,order:text.slice(0,100)};reply='Enter the product SKU.';}
          else if(d.step===2&&text){d={...d,step:3,sku:text.slice(0,100)};reply='Enter the active defect type code.';}
          else if(d.step===3&&text){d={...d,step:4,defectCode:text.slice(0,50)};reply='Enter a short complaint title.';}
          else if(d.step===4&&text.length>=3){d={...d,step:5,title:text.slice(0,200)};reply='Describe the issue.';}
          else if(d.step===5&&text.length>=3){d={...d,step:6,description:text.slice(0,5000)};reply='Send one photo of the defect (JPEG, PNG or WebP, up to 3 MB).';}
          else if(d.step===6&&m.message_type==='image'&&m.media_id){d={...d,step:7,photo:await media(m.media_id)};reply='Send SUBMIT to create the complaint or CANCEL to stop.';}
          else if(d.step===7&&command==='SUBMIT'){
            const existing=(await c.query('SELECT id FROM quality_cases WHERE tenant_id=$1 AND whatsapp_message_id=$2',[tenant,m.provider_message_id])).rows[0];
            const ticket=existing||await createComplaint({tenantId:tenant,userId:user.id,roleId:user.role_id},
              {order:d.order!,sku:d.sku!,defectCode:d.defectCode!,title:d.title!,description:d.description!,photos:[d.photo!]},
              'whatsapp',m.provider_message_id);
            d={step:0};reply='Complaint '+ticket.id+' submitted.';
          } else if(d.step>0) reply='Please provide the requested entry, or send CANCEL. '+help;
          await c.query(`UPDATE whatsapp_intake_sessions SET state=$4,updated_at=now()
            WHERE tenant_id=$1 AND sender=$2 AND phone_number_id=$3`,[tenant,m.sender,m.phone_number_id,JSON.stringify(d)]);
        }
        await c.query(`UPDATE whatsapp_messages SET processing_status='processed',reply_text=$3,error_text=NULL
          WHERE tenant_id=$1 AND id=$2`,[tenant,m.id,reply]);
        m.reply_text=reply;
      }
      await send(m.phone_number_id,m.sender,m.reply_text);
      await c.query('UPDATE whatsapp_messages SET reply_sent_at=now(),error_text=NULL WHERE tenant_id=$1 AND id=$2',[tenant,m.id]);
    } catch {
      await c.query(`UPDATE whatsapp_messages SET attempts=attempts+1,next_attempt_at=now()+interval '5 minutes',
        error_text='Processing or provider delivery failed' WHERE tenant_id=$1 AND id=$2`,[tenant,m.id]);
    }
    return true;
  });
}
export async function runWhatsAppQueue() {
  const tenants=(await adminPool.query(`SELECT DISTINCT tenant_id FROM whatsapp_messages WHERE attempts<8 AND next_attempt_at<=now()
    AND (processing_status IN ('received','failed') OR (processing_status='processed' AND reply_sent_at IS NULL AND reply_text IS NOT NULL))`)).rows;
  let count=0;
  for(const t of tenants)for(let i=0;i<30;i++){if(!await processOne(t.tenant_id))break;count++;}
  return count;
}
