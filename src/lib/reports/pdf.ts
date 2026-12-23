import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
export async function reportPdf(title:string,headers:string[],rows:unknown[][]) {
 const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica);
 let page=doc.addPage([612,792]), y=745, pageNo=1;
 const clean=(v:unknown)=>String(v??'').replace(/[^\x20-\x7E]/g,'?');
 function line(s:string,size=10) {
  if(y<48){page=doc.addPage([612,792]);y=745;pageNo++;page.drawText(title+' - '+pageNo,{x:36,y,font,size:12});y-=24;}
  page.drawText(clean(s),{x:36,y,font,size,color:rgb(0.09,0.16,0.24)});y-=size+4;
 }
 line(clean(title),16);line(headers.join(' | '),10);y-=6;
 for(const row of rows){
  const words=row.map((v,i)=>headers[i]+': '+clean(v)).join(' | ');
  let part='';
  for(const word of words.split(' ')){
   const next=part?part+' '+word:word;
   if(font.widthOfTextAtSize(next,10)>540&&part){line(part);part=word.slice(0,90);}else part=next;
  }
  if(part)line(part);y-=6;
 }
 return Buffer.from(await doc.save()).toString('base64');
}
