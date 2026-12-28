import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { assignedInspectionScope } from "@/lib/auth/inspection-scope";
import { withTenantContext } from "@/db";
import { recordAuditEvent } from "@/lib/audit";

const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const escapeLike=(v:string)=>v.replace(/[\\%_]/g,"\\$&");
async function actor(req:NextRequest){return getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value||"");}
const costInput=z.object({inspectionId:z.string().uuid(),kind:z.enum(["rework","scrap","other"]),
  amount:z.number().finite().positive().max(999999999999),currency:z.string().regex(/^[A-Z]{3}$/),
  note:z.string().trim().min(3).max(2000)});

export async function GET(req:NextRequest){
  const s=await actor(req);if(!s?.user.tenantId)return reply({error:"Unauthorized"},401);
  const {tenantId,userId,roleId}=s.user, can=(p:string)=>hasPermission(roleId,p);
  const all=can("qc:read_all")||can("reports:view_all")||can("reports:read_all");
  const view=req.nextUrl.searchParams.get("view")||"tasks";
  const employeeOnly=!all&&!can("qc:read_assigned")&&can("complaint:read_own");
  if(!all&&!can("qc:read_assigned")&&!employeeOnly)return reply({error:"Forbidden"},403);
  if(employeeOnly&&view!=="tasks")return reply({error:"Forbidden"},403);
  const q=(req.nextUrl.searchParams.get("q")||"").trim().slice(0,100);
  const qLike=`%${escapeLike(q)}%`;
  const scope=all?"true":assignedInspectionScope(roleId,3,"i");
  return withTenantContext({tenantId,userId,isSuperAdmin:s.user.isSuperAdmin},async c=>{
    if(view==="tasks"){
      const stageTasks=(await c.query(`SELECT st.id,st.stage,st.planned_date::text,st.delay_reason,po.order_number,p.sku,p.id product_id,
        mp.id plan_id,st.order_item_id,
        CASE WHEN st.stage='dispatch' THEN EXISTS(SELECT 1 FROM qc_dispatch_clearances dc
          WHERE dc.tenant_id=st.tenant_id AND dc.order_item_id=st.order_item_id AND dc.status='dispatched')
        ELSE EXISTS(SELECT 1 FROM manufacturing_events e WHERE e.tenant_id=st.tenant_id AND e.plan_id=mp.id
          AND e.step_index=array_position(mp.steps,st.stage)-1 AND e.outcome='pass') END completed,
        CASE WHEN st.stage='dispatch' THEN (SELECT max(sh.dispatched_at) FROM qc_dispatch_shipments sh
          JOIN qc_dispatch_clearances dc ON dc.id=sh.clearance_id AND dc.tenant_id=sh.tenant_id
          WHERE sh.tenant_id=st.tenant_id AND dc.order_item_id=st.order_item_id AND dc.status='dispatched')
        ELSE (SELECT max(e.recorded_at) FROM manufacturing_events e WHERE e.tenant_id=st.tenant_id
          AND e.plan_id=mp.id AND e.step_index=array_position(mp.steps,st.stage)-1 AND e.outcome='pass') END completed_at
        FROM production_stage_tasks st JOIN production_order_items oi ON oi.id=st.order_item_id AND oi.tenant_id=st.tenant_id
        JOIN production_orders po ON po.id=oi.order_id AND po.tenant_id=oi.tenant_id
        JOIN products p ON p.id=oi.product_id AND p.tenant_id=oi.tenant_id
        LEFT JOIN manufacturing_plans mp ON mp.order_item_id=oi.id AND mp.tenant_id=oi.tenant_id
        WHERE st.tenant_id=$1 AND st.assigned_to=$2 AND po.status NOT IN ('completed','cancelled') ORDER BY st.planned_date,po.order_number LIMIT 300`,
        [tenantId,userId])).rows;
      const now=new Date();
      const weekStart=new Date(now);weekStart.setHours(0,0,0,0);weekStart.setDate(now.getDate()-((now.getDay()+6)%7));
      const monthStart=new Date(now.getFullYear(),now.getMonth(),1);
      const completionSummary={week:stageTasks.filter(t=>t.completed_at&&new Date(t.completed_at)>=weekStart).length,
        month:stageTasks.filter(t=>t.completed_at&&new Date(t.completed_at)>=monthStart).length};
      // Complaints waiting for this person: to fix, or for managers to review or check.
      const decides=["QA_MANAGER","COMPANY_ADMIN"].includes(roleId);
      const complaints=(await c.query(`SELECT q.id,q.product_id,q.title,q.status,q.due_date::text,po.order_number,p.sku,(q.owner_id=$2) IS TRUE mine
        FROM quality_cases q LEFT JOIN products p ON p.id=q.product_id AND p.tenant_id=q.tenant_id
        LEFT JOIN production_orders po ON po.id=q.order_id AND po.tenant_id=q.tenant_id
        WHERE q.tenant_id=$1 AND q.kind='complaint' AND (q.owner_id=$2 AND q.status IN ('assigned','in_progress')
          OR $3::boolean AND (q.status IN ('new','open','reopened','under_review','verified') OR q.status IN ('awaiting_qc','resolved') AND q.owner_id IS DISTINCT FROM $2))
        ORDER BY q.due_date NULLS LAST,q.created_at LIMIT 100`,[tenantId,userId,decides])).rows;
      if(employeeOnly){
        const actions=(await c.query(`SELECT a.id,a.case_id,a.description,a.due_date::text,q.title,q.product_id FROM quality_case_actions a
          JOIN quality_cases q ON q.id=a.case_id AND q.tenant_id=a.tenant_id
          WHERE a.tenant_id=$1 AND a.owner_id=$2 AND a.completed_at IS NULL AND q.status IN ('open','assigned')
          ORDER BY a.due_date LIMIT 100`,[tenantId,userId])).rows;
        const rework=can("rework:update_assigned")?(await c.query(`SELECT r.id,r.rework_number,r.rework_status,p.sku,p.id product_id,po.order_number,r.target_completion_date
          FROM rework_orders r JOIN products p ON p.id=r.product_id AND p.tenant_id=r.tenant_id JOIN production_orders po ON po.id=r.order_id AND po.tenant_id=r.tenant_id
          WHERE r.tenant_id=$1 AND r.assigned_to_user_id=$2 AND r.rework_status IN ('open','assigned','in_progress','reinspection_failed') AND po.status<>'cancelled'
          ORDER BY r.target_completion_date ASC NULLS LAST LIMIT 100`,[tenantId,userId])).rows:[];
        return reply({actions,complaints,stageTasks,completionSummary,rework});
      }
      const inspections=(await c.query(`SELECT i.id,i.inspection_number,i.stage,i.status,p.sku,p.id product_id,po.order_number
        FROM qc_inspections i JOIN products p ON p.id=i.product_id AND p.tenant_id=i.tenant_id
        JOIN production_orders po ON po.id=i.order_id AND po.tenant_id=i.tenant_id
        WHERE i.tenant_id=$1 AND i.inspector_id=$2 AND i.status IN ('draft','assigned','in_progress') AND po.status NOT IN ('completed','cancelled')
        ORDER BY i.created_at DESC LIMIT 100`,[tenantId,userId])).rows;
      const approvals=can("qc:approve")?(await c.query(`SELECT i.id,i.inspection_number,i.stage,i.status,p.sku,p.id product_id,po.order_number
        FROM qc_inspections i JOIN products p ON p.id=i.product_id AND p.tenant_id=i.tenant_id
        JOIN production_orders po ON po.id=i.order_id AND po.tenant_id=i.tenant_id
        WHERE i.tenant_id=$1 AND i.inspector_id<>$2 AND i.status IN ('submitted','under_review') AND po.status<>'cancelled'
        ORDER BY i.submitted_at ASC NULLS LAST LIMIT 100`,[tenantId,userId])).rows:[];
      const rework=(await c.query(`SELECT r.id,r.rework_number,r.rework_status,p.sku,p.id product_id,po.order_number,r.target_completion_date
        FROM rework_orders r JOIN products p ON p.id=r.product_id AND p.tenant_id=r.tenant_id
        JOIN production_orders po ON po.id=r.order_id AND po.tenant_id=r.tenant_id
        WHERE r.tenant_id=$1 AND r.assigned_to_user_id=$2 AND r.rework_status NOT IN ('closed','rejected','reinspection_passed') AND po.status<>'cancelled'
        ORDER BY r.target_completion_date ASC NULLS LAST LIMIT 100`,[tenantId,userId])).rows;
      const plans=(await c.query(`SELECT m.id,po.order_number,p.sku,p.id product_id FROM manufacturing_plans m
        JOIN production_order_items oi ON oi.id=m.order_item_id AND oi.tenant_id=m.tenant_id
        JOIN production_orders po ON po.id=oi.order_id AND po.tenant_id=m.tenant_id
        JOIN products p ON p.id=m.product_id AND p.tenant_id=m.tenant_id
        WHERE m.tenant_id=$1 AND m.assigned_to=$2 AND po.status NOT IN ('completed','cancelled') AND EXISTS (
          SELECT 1 FROM generate_subscripts(m.steps,1) n WHERE coalesce((
            SELECT e.outcome FROM manufacturing_events e WHERE e.tenant_id=$1 AND e.plan_id=m.id AND e.step_index=n-1
            ORDER BY e.recorded_at DESC,e.id DESC LIMIT 1),'fail')='fail')
        ORDER BY m.created_at DESC LIMIT 100`,[tenantId,userId])).rows;
      const actions=(await c.query(`SELECT a.id,a.case_id,a.description,a.due_date::text,q.title,q.product_id FROM quality_case_actions a
        JOIN quality_cases q ON q.id=a.case_id AND q.tenant_id=a.tenant_id
        WHERE a.tenant_id=$1 AND a.owner_id=$2 AND a.completed_at IS NULL AND q.status IN ('open','assigned')
        ORDER BY a.due_date LIMIT 100`,[tenantId,userId])).rows;
      return reply({inspections,approvals,rework,plans,actions,complaints,stageTasks,completionSummary});
    }
    if(view==="trace"){
      if(!q)return reply({lines:[]});
      if(!can("orders:read"))return reply({error:"Forbidden"},403);
      const lines=(await c.query(`SELECT oi.id,oi.batch_number,oi.ordered_quantity,po.order_number,p.sku,p.name product_name,
        m.sourcing,m.supplier_name,m.steps,
        coalesce((SELECT jsonb_agg(jsonb_build_object('stage',m.steps[e.step_index+1],'outcome',e.outcome,
          'notes',e.notes,'rootCause',e.root_cause,'correction',e.correction,'verification',e.verification)
          ORDER BY e.recorded_at,e.id) FROM manufacturing_events e WHERE e.tenant_id=$1 AND e.plan_id=m.id), '[]') checkpoints,
        coalesce((SELECT jsonb_agg(jsonb_build_object('item',h.item_name,'batch',h.batch,'supplier',h.supplier_name,
          'result',(SELECT hc.outcome FROM manufacturing_hardware_checks hc WHERE hc.tenant_id=$1 AND hc.hardware_id=h.id
          ORDER BY hc.recorded_at DESC,hc.id DESC LIMIT 1))) FROM manufacturing_hardware h
          WHERE h.tenant_id=$1 AND h.plan_id=m.id), '[]') hardware,
        coalesce((SELECT jsonb_agg(jsonb_build_object('id',i.id,'number',i.inspection_number,'stage',i.stage,'status',i.status,
          'inspected',i.inspected_quantity,'accepted',i.accepted_quantity,'rework',i.rework_quantity,'rejected',i.rejected_quantity)
          ORDER BY i.created_at) FROM qc_inspections i WHERE i.tenant_id=$1 AND i.order_item_id=oi.id AND (${scope})), '[]') inspections,
        coalesce((SELECT jsonb_agg(jsonb_build_object('number',r.rework_number,'status',r.rework_status,'notes',r.rework_notes))
          FROM rework_orders r JOIN qc_inspections i ON i.id=r.original_inspection_id AND i.tenant_id=r.tenant_id
          WHERE r.tenant_id=$1 AND r.order_item_id=oi.id AND (${scope})), '[]') rework,
        coalesce((SELECT jsonb_agg(jsonb_build_object('number',d.clearance_number,'cleared',d.cleared_quantity,
          'dispatched',d.dispatched_quantity,'status',d.status,'shipments',coalesce((
          SELECT jsonb_agg(jsonb_build_object('number',sh.shipment_number,'quantity',sh.quantity_shipped,'tracking',sh.waybill_or_tracking))
          FROM qc_dispatch_shipments sh WHERE sh.tenant_id=$1 AND sh.clearance_id=d.id), '[]')))
          FROM qc_dispatch_clearances d WHERE d.tenant_id=$1 AND d.order_item_id=oi.id AND (${all?"true":`EXISTS(SELECT 1 FROM qc_inspections i WHERE i.id=d.inspection_id AND (${scope}))`})), '[]') clearances
        FROM production_order_items oi JOIN production_orders po ON po.id=oi.order_id AND po.tenant_id=oi.tenant_id
        JOIN products p ON p.id=oi.product_id AND p.tenant_id=oi.tenant_id
        LEFT JOIN manufacturing_plans m ON m.order_item_id=oi.id AND m.tenant_id=oi.tenant_id
        WHERE oi.tenant_id=$1 AND concat_ws(' ',po.order_number,p.sku,p.name,oi.batch_number) ILIKE $4 ESCAPE '\\'
        AND ($2::boolean OR EXISTS(SELECT 1 FROM qc_inspections i WHERE i.tenant_id=$1 AND i.order_item_id=oi.id AND (${scope}))
          OR m.assigned_to=$3)
        ORDER BY po.created_at DESC LIMIT 100`,[tenantId,all,userId,qLike])).rows;
      return reply({lines});
    }
    if(view==="history"){
      if(!q)return reply({history:[]});
      const history=(await c.query(`SELECT p.sku,d.defect_code,d.description,d.severity,d.created_at,
        i.inspection_number,po.order_number,r.id rework_id,r.rework_number,r.rework_status,r.rework_notes,r.reinspection_id,
        qc.confirmed_root_cause,qc.corrective_action,qc.preventive_action
        FROM qc_defects d JOIN qc_inspections i ON i.id=d.inspection_id AND i.tenant_id=d.tenant_id
        JOIN products p ON p.id=i.product_id AND p.tenant_id=i.tenant_id
        JOIN production_orders po ON po.id=i.order_id AND po.tenant_id=i.tenant_id
        LEFT JOIN rework_orders r ON r.defect_id=d.id AND r.tenant_id=d.tenant_id
        LEFT JOIN quality_cases qc ON qc.defect_id=d.id AND qc.tenant_id=d.tenant_id AND qc.kind='capa'
        WHERE d.tenant_id=$1 AND p.sku ILIKE $2 ESCAPE '\\' AND i.status IN ('submitted','under_review','approved','rework_required','rejected','completed')
          AND ($3::boolean OR ${all?"true":assignedInspectionScope(roleId,4,"i")})
        ORDER BY d.created_at DESC LIMIT 200`,all?[tenantId,qLike,true]:[tenantId,qLike,false,userId])).rows;
      return reply({history});
    }
    if(view==="suppliers"||view==="metrics"){
      if(!all)return reply({error:"Company quality reporting permission required."},403);
      if(view==="suppliers"){
        const suppliers=(await c.query(`WITH lines AS (
          SELECT m.supplier_id,m.id,oi.id order_item_id FROM manufacturing_plans m
          JOIN production_order_items oi ON oi.id=m.order_item_id AND oi.tenant_id=m.tenant_id
          WHERE m.tenant_id=$1 AND m.supplier_id IS NOT NULL
        ), results AS (
          SELECT l.supplier_id,count(DISTINCT l.id)::int lines,count(i.id)::int inspections,
            coalesce(sum(i.inspected_quantity),0)::int inspected,coalesce(sum(i.rejected_quantity),0)::int rejected,
            coalesce(sum(i.rework_quantity),0)::int rework FROM lines l LEFT JOIN qc_inspections i
            ON i.tenant_id=$1 AND i.order_item_id=l.order_item_id AND i.stage='final'
            AND i.rework_order_id IS NULL AND i.status IN ('submitted','under_review','approved','rework_required','rejected','completed')
          GROUP BY l.supplier_id
        ) SELECT s.id,s.name,s.contact,coalesce(r.lines,0) lines,coalesce(r.inspections,0) inspections,
          coalesce(r.inspected,0) inspected,coalesce(r.rejected,0) rejected,coalesce(r.rework,0) rework
          FROM manufacturing_suppliers s LEFT JOIN results r ON r.supplier_id=s.id
          WHERE s.tenant_id=$1 ORDER BY s.name`,[tenantId])).rows;
        const hardware=(await c.query(`WITH latest AS (
          SELECT DISTINCT ON (hardware_id) hardware_id,outcome FROM manufacturing_hardware_checks
          WHERE tenant_id=$1 ORDER BY hardware_id,recorded_at DESC,id DESC
        ) SELECT s.id,s.name,count(h.id)::int lots,coalesce(sum(h.quantity),0)::int quantity,
          count(h.id) FILTER (WHERE l.outcome='fail')::int failed_lots,
          coalesce(sum(h.quantity) FILTER (WHERE l.outcome='fail'),0)::int failed_quantity
          FROM manufacturing_suppliers s JOIN manufacturing_hardware h ON h.supplier_id=s.id AND h.tenant_id=s.tenant_id
          LEFT JOIN latest l ON l.hardware_id=h.id WHERE s.tenant_id=$1 GROUP BY s.id,s.name ORDER BY s.name`,[tenantId])).rows;
        return reply({suppliers,hardware});
      }
      const metrics=(await c.query(`SELECT p.sku,count(*)::int inspections,sum(i.inspected_quantity)::int inspected,
        sum(i.accepted_quantity)::int accepted,sum(i.rejected_quantity)::int rejected,sum(i.rework_quantity)::int rework
        FROM qc_inspections i JOIN products p ON p.id=i.product_id AND p.tenant_id=i.tenant_id
        WHERE i.tenant_id=$1 AND i.rework_order_id IS NULL AND i.status IN ('submitted','under_review','approved','rework_required','rejected','completed')
          AND coalesce(i.submitted_at,i.approved_at,i.created_at)>=now()-interval '90 days'
        GROUP BY p.sku ORDER BY sum(i.rejected_quantity) DESC,p.sku LIMIT 500`,[tenantId])).rows;
      const costs=(await c.query(`SELECT kind,currency,sum(amount)::text amount FROM quality_cost_entries
        WHERE tenant_id=$1 AND created_at>=now()-interval '90 days' GROUP BY kind,currency ORDER BY currency,kind`,[tenantId])).rows;
      const yieldByProduct=(await c.query(`WITH first_final AS (
        SELECT DISTINCT ON (order_item_id) product_id,inspected_quantity,accepted_quantity,created_at,submitted_at
        FROM qc_inspections WHERE tenant_id=$1 AND stage='final' AND rework_order_id IS NULL
          AND status IN ('submitted','under_review','approved','rework_required','rejected','completed')
        ORDER BY order_item_id,created_at,id
      ) SELECT p.sku,sum(f.inspected_quantity)::int inspected,sum(f.accepted_quantity)::int accepted
        FROM first_final f JOIN products p ON p.id=f.product_id AND p.tenant_id=$1
        WHERE coalesce(f.submitted_at,f.created_at)>=now()-interval '90 days'
        GROUP BY p.sku ORDER BY p.sku LIMIT 500`,[tenantId])).rows;
      return reply({metrics,costs,yieldByProduct});
    }
    return reply({error:"Unknown view."},400);
  });
}

export async function POST(req:NextRequest){
  const s=await actor(req);if(!s?.user.tenantId)return reply({error:"Unauthorized"},401);
  const {tenantId,userId,roleId}=s.user,can=(p:string)=>hasPermission(roleId,p);
  const all=can("qc:update_all");
  if(!all&&!can("qc:update_assigned"))return reply({error:"Forbidden"},403);
  const parsed=costInput.safeParse(await req.json().catch(()=>null));if(!parsed.success)return reply({error:"Check cost details."},400);
  const v=parsed.data;
  const result=await withTenantContext({tenantId,userId,isSuperAdmin:s.user.isSuperAdmin},async c=>{
    const inspection=await c.query(`SELECT 1 FROM qc_inspections WHERE tenant_id=$1 AND id=$2 AND ($3::boolean OR inspector_id=$4)`,
      [tenantId,v.inspectionId,all,userId]);
    if(!inspection.rowCount)return null;
    return (await c.query(`INSERT INTO quality_cost_entries(tenant_id,inspection_id,kind,amount,currency,note,recorded_by)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,[tenantId,v.inspectionId,v.kind,v.amount,v.currency,v.note,userId])).rows[0];
  });
  if(!result)return reply({error:"Inspection not found or not assigned."},404);
  await recordAuditEvent({tenantId,userId,actorRole:roleId,action:"QUALITY_COST_RECORDED",entityType:"quality_cost",entityId:result.id});
  return reply(result,201);
}
