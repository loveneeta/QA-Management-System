import crypto from 'crypto';
import sharp from 'sharp';
import { NextRequest, NextResponse } from 'next/server';
import { getSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { withTenantContext } from '@/db';
import { validatePhoto, ComplaintError } from '@/lib/complaints/service';
import { complaintActions } from '@/lib/complaints/status';
import { saveTenantFile, deleteTenantFile } from '@/lib/storage';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const token=req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const s=token ? await getSession(token) : null;
  if (!s?.user.tenantId) return NextResponse.json({error:'Unauthorized'}, {status:401});
  const {tenantId,userId,roleId}=s.user;
  const {id}=await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({error:'Invalid case ID'}, {status:400});
  const body=await req.json().catch(()=>null);
  if (!body || !['before','after'].includes(body.category) || typeof body.photo!=='string')
    return NextResponse.json({error:'A before or after photo is required.'}, {status:400});
  let folder='';
  const saved:string[]=[];
  try {
    const photo=await validatePhoto(body.photo);
    const result=await withTenantContext({tenantId,userId,isSuperAdmin:s.user.isSuperAdmin},async c=>{
      const manager=['QA_MANAGER','COMPANY_ADMIN'].includes(roleId);
      const q=(await c.query(`SELECT q.kind,q.status,q.owner_id,q.reporter_id,EXISTS
        (SELECT 1 FROM quality_case_actions a WHERE a.tenant_id=q.tenant_id AND a.case_id=q.id AND a.owner_id=$3) has_action
        FROM quality_cases q WHERE q.tenant_id=$1 AND q.id=$2 FOR UPDATE OF q`,[tenantId,id,userId])).rows[0];
      const capa=q?.kind==='capa';
      const allowed=!!q&&(capa?['open','assigned'].includes(q.status)&&(manager||q.owner_id===userId||q.has_action)
        :complaintActions({roleId,userId},q).includes('photo')&&body.category==='after');
      if (!allowed) throw new ComplaintError(capa||!q?'Active CAPA not found or access denied.':'Photos of the fix can be added by the person fixing it or a manager.',404);
      folder=`${capa?'capa':'complaints'}/${id}`;
      const eid=crypto.randomUUID(), hash=(b:Buffer)=>crypto.createHash('sha256').update(b).digest('hex');
      const meta=await sharp(photo).metadata();
      const overlay=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${meta.width}" height="48"><rect width="100%" height="100%" fill="#172b43"/><text x="8" y="20" fill="white" font-size="12">${capa?'CAPA':'Complaint'} ${id} · ${body.category} correction</text><text x="8" y="38" fill="white" font-size="10">${new Date().toISOString()}</text></svg>`);
      const wm=await sharp(photo).rotate().composite([{input:overlay,gravity:'south'}]).jpeg().toBuffer();
      const derivative=await sharp(wm).resize({width:1200,withoutEnlargement:true}).webp().toBuffer();
      const put=async(name:string,buffer:Buffer,mimeType:string)=>{
        const f=await saveTenantFile({tenantId,subfolder:folder,fileName:name,buffer,mimeType}); saved.push(name); return f.fileUrl;
      };
      const original=await put(`orig_${eid}.${meta.format==='jpeg'?'jpg':meta.format}`,photo,`image/${meta.format}`);
      const watermarked=await put(`wm_${eid}.jpg`,wm,'image/jpeg');
      const derivativePath=await put(`drv_${eid}.webp`,derivative,'image/webp');
      await c.query(`INSERT INTO quality_case_evidence(id,tenant_id,case_id,uploaded_by,original_file_path,watermarked_file_path,
        derivative_file_path,mime_type,file_size_bytes,sha256_original,sha256_watermarked,sha256_derivative,category,file_name)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [eid,tenantId,id,userId,original,watermarked,derivativePath,`image/${meta.format}`,photo.length,hash(photo),hash(wm),hash(derivative),body.category,`orig_${eid}.${meta.format==='jpeg'?'jpg':meta.format}`]);
      await c.query('INSERT INTO quality_case_events(tenant_id,case_id,actor_id,action,details) VALUES($1,$2,$3,$4,$5)',
        [tenantId,id,userId,'evidence_added',JSON.stringify({evidenceId:eid,category:body.category,shared:true})]);
      return eid;
    });
    return NextResponse.json({id:result},{status:201});
  } catch(e) {
    await Promise.all(saved.map(fileName=>deleteTenantFile({tenantId,subfolder:folder,fileName}).catch(()=>false)));
    if(e instanceof ComplaintError) return NextResponse.json({error:e.message},{status:e.status});
    console.error('CAPA evidence',e); return NextResponse.json({error:'Evidence upload failed.'},{status:500});
  }
}
