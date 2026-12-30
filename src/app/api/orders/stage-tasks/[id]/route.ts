import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { withTenantContext } from "@/db";
import { recordAuditEvent } from "@/lib/audit";
import { stageTaskRoles } from "@/lib/manufacturing";

const input = z.object({ plannedDate:z.string().date(), assignedTo:z.string().uuid(),
  delayReason:z.string().trim().max(1000).optional(),
  /** Also change the same stage on every other lot of this product in the order. */
  allLots:z.boolean().optional() });
class LotDates extends Error {}
const dateOnly=(value:Date|string)=>new Date(value).toISOString().slice(0,10);

export async function PATCH(req:NextRequest,{params}:{params:Promise<{id:string}>}) {
  const session=await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value||"");
  if(!session?.user.tenantId)return NextResponse.json({error:"Unauthorized"},{status:401});
  if(!session.user.isSuperAdmin&&!hasPermission(session.user.roleId,"orders:manage"))
    return NextResponse.json({error:"Forbidden"},{status:403});
  const {id}=await params;
  if(!z.string().uuid().safeParse(id).success)return NextResponse.json({error:"Invalid task ID"},{status:400});
  const parsed=input.safeParse(await req.json().catch(()=>null));
  if(!parsed.success)return NextResponse.json({error:"Valid date and assignee required"},{status:400});
  const {tenantId,userId}=session.user;
  let result;
  try{ result=await withTenantContext({tenantId,userId,isSuperAdmin:session.user.isSuperAdmin},async client=>{
    const old=(await client.query(`SELECT st.*,po.target_dispatch_date FROM production_stage_tasks st
      JOIN production_order_items oi ON oi.id=st.order_item_id AND oi.tenant_id=st.tenant_id
      JOIN production_orders po ON po.id=oi.order_id AND po.tenant_id=oi.tenant_id
      WHERE st.tenant_id=$1 AND st.id=$2 FOR UPDATE OF st`,[tenantId,id])).rows[0];
    if(!old)return {error:"Task not found",status:404};
    const member=await client.query(`SELECT tm.role_id FROM tenant_memberships tm JOIN users u ON u.id=tm.user_id
      WHERE tm.tenant_id=$1 AND tm.user_id=$2 AND tm.status='active' AND u.status='active'`,
      [tenantId,parsed.data.assignedTo]);
    if(!member.rowCount||!stageTaskRoles[old.stage]?.includes(member.rows[0].role_id))
      return {error:"Select an active employee authorized for this stage",status:400};
    if(dateOnly(old.planned_date)!==parsed.data.plannedDate && !parsed.data.delayReason)
      return {error:"Give a reason when changing a planned date",status:400};
    const peers=(await client.query(`SELECT stage,planned_date FROM production_stage_tasks
      WHERE tenant_id=$1 AND order_item_id=$2 AND id<>$3`,[tenantId,old.order_item_id,id])).rows;
    const order=["assembly_fit","polishing","packing","dispatch"];
    if(peers.some(p=>order.indexOf(p.stage)<order.indexOf(old.stage)
      ? dateOnly(p.planned_date)>parsed.data.plannedDate
      : dateOnly(p.planned_date)<parsed.data.plannedDate))
      return {error:"Date must follow the previous stage and precede the next stage",status:400};
    if(old.stage==="dispatch"){
      const laterPacking=await client.query(`SELECT 1 FROM production_stage_tasks st
        JOIN production_order_items oi ON oi.id=st.order_item_id AND oi.tenant_id=st.tenant_id
        JOIN production_order_items source ON source.order_id=oi.order_id AND source.tenant_id=oi.tenant_id
        WHERE st.tenant_id=$1 AND source.id=$2 AND st.stage='packing' AND st.planned_date>$3::date LIMIT 1`,
        [tenantId,old.order_item_id,parsed.data.plannedDate]);
      if(laterPacking.rowCount)return {error:"Dispatch cannot precede packing on another order line",status:400};
    }
    const updated=(await client.query(`UPDATE production_stage_tasks SET planned_date=$3,assigned_to=$4,
      delay_reason=$5,updated_by=$6,updated_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [tenantId,id,parsed.data.plannedDate,parsed.data.assignedTo,parsed.data.delayReason||null,userId])).rows[0];
    if(old.stage==="dispatch"){
      await client.query(`UPDATE production_stage_tasks st SET planned_date=$3,delay_reason=$4,updated_by=$5,updated_at=now()
        FROM production_order_items oi JOIN production_order_items source ON source.order_id=oi.order_id
        WHERE st.tenant_id=$1 AND st.order_item_id=oi.id AND st.stage='dispatch'
          AND source.id=$2 AND source.tenant_id=$1 AND oi.tenant_id=$1 AND st.id<>$6`,
        [tenantId,old.order_item_id,parsed.data.plannedDate,parsed.data.delayReason||null,userId,id]);
      await client.query(`UPDATE production_orders po SET target_dispatch_date=$3::date::timestamp AT TIME ZONE 'UTC',updated_at=now()
        FROM production_order_items oi WHERE oi.id=$2 AND oi.tenant_id=$1 AND po.id=oi.order_id AND po.tenant_id=$1`,
        [tenantId,old.order_item_id,parsed.data.plannedDate]);
    }
    let otherLots=0;
    if(parsed.data.allLots){
      const lots=`FROM production_order_items oi JOIN production_order_items source ON source.order_id=oi.order_id AND source.product_id=oi.product_id AND source.tenant_id=oi.tenant_id
        WHERE oi.tenant_id=$1 AND source.id=$2 AND oi.id<>$2`;
      // Lots may have been given their own dates earlier; those must still run in order afterwards.
      const clash=(await client.query(`SELECT count(DISTINCT peer.order_item_id)::int n FROM production_stage_tasks peer
        WHERE peer.tenant_id=$1 AND peer.order_item_id IN (SELECT oi.id ${lots}) AND peer.stage<>$3
          AND CASE WHEN array_position($5::text[],peer.stage::text)<array_position($5::text[],$3::text) THEN peer.planned_date>$4::date ELSE peer.planned_date<$4::date END`,
        [tenantId,old.order_item_id,old.stage,parsed.data.plannedDate,order])).rows[0].n;
      if(clash)throw new LotDates(`${clash} other ${clash===1?"lot has":"lots have"} dates that do not fit this change. Change ${clash===1?"it":"them"} first, or change only this lot.`);
      otherLots=(await client.query(`UPDATE production_stage_tasks st SET planned_date=$4,assigned_to=$5,delay_reason=$6,updated_by=$7,updated_at=now()
        WHERE st.tenant_id=$1 AND st.stage=$3 AND st.order_item_id IN (SELECT oi.id ${lots})`,
        [tenantId,old.order_item_id,old.stage,parsed.data.plannedDate,parsed.data.assignedTo,parsed.data.delayReason||null,userId])).rowCount||0;
    }
    return {otherLots,task:updated,before:{plannedDate:old.planned_date,assignedTo:old.assigned_to}};
  });
  }catch(error){ if(error instanceof LotDates)return NextResponse.json({error:error.message},{status:400}); throw error; }
  if("error" in result)return NextResponse.json({error:result.error},{status:result.status});
  await recordAuditEvent({tenantId,userId,actorRole:session.user.roleId,action:"STAGE_TASK_UPDATED",
    entityType:"production_stage_task",entityId:id,changes:{before:result.before,after:result.task,
      otherLotsChanged:result.otherLots,reason:parsed.data.delayReason||null},ipAddress:req.headers.get("x-forwarded-for")||"127.0.0.1"});
  return NextResponse.json({task:result.task,otherLots:result.otherLots},{headers:{"Cache-Control":"private, no-store"}});
}
