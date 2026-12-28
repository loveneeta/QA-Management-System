import { refuseBlockedSupplier } from "@/lib/iso/suppliers";
import { z } from "zod";
import type { PoolClient } from "pg";

export const stageLabels: Record<string, string> = {
  supplier_qc: "Supplier quality check", incoming_goods: "Incoming goods QC",
  hardware: "Hardware and consumables QC", raw_material: "Raw material QC",
  machining: "Machining and component QC", assembly_fit: "White goods: assembly fit and function QC",
  assembly_verify: "Independent assembly verification", supplier_handover: "Supplier handover review", sanding: "Sanding QC",
  polishing: "Polishing and finish QC", inline: "Inline QC (first pieces)", midline: "Midline QC", final: "Final QC", packing: "Packing and label check",
};
export const stageTaskRoles:Record<string,string[]> = {
  assembly_fit:["QA_INSPECTOR","QA_MANAGER"],
  polishing:["QA_INSPECTOR","QA_MANAGER"],
  packing:["QA_MANAGER"],
  dispatch:["COMPANY_ADMIN","PRODUCTION_SUPERVISOR","QA_MANAGER"],
};
export const routingSchema = z.object({
  sourcing: z.enum(["in_house", "outsource"]),
  entryStage: z.enum(["raw_material", "component", "assembly", "supplier"]),
  supplierId: z.string().uuid().or(z.literal("")).optional(),
  finishInHouse: z.boolean().default(false),
}).superRefine((v, ctx) => {
  if (v.sourcing === "outsource" && (!v.supplierId || v.entryStage !== "supplier"))
    ctx.addIssue({ code: "custom", message: "Outsourced work requires a supplier and supplier entry stage." });
  if (v.sourcing === "in_house" && v.entryStage === "supplier")
    ctx.addIssue({ code: "custom", message: "Select raw material, component or assembly for in house work." });
});
export type RoutingInput = z.infer<typeof routingSchema>;
export function routeSteps(input: RoutingInput): string[] {
  if (input.sourcing === "outsource") return [
    "supplier_qc", "incoming_goods", "hardware", "assembly_fit", "assembly_verify", "supplier_handover",
    ...(input.finishInHouse ? ["sanding", "polishing", "midline"] : []), "final", "packing",
  ];
  return [
    "hardware",
    ...(input.entryStage === "raw_material" ? ["raw_material"] : []),
    ...(input.entryStage !== "assembly" ? ["machining"] : []),
    "assembly_fit", "assembly_verify", "inline", "sanding", "polishing", "midline", "final", "packing",
  ];
}
export async function createManufacturingPlan(client: PoolClient, tenantId: string, userId: string,
  itemId: string, productId: string, input: RoutingInput) {
  let supplierName:string|null=null;
  if (input.sourcing==="outsource") {
    const supplier=(await client.query("SELECT name FROM manufacturing_suppliers WHERE tenant_id=$1 AND id=$2",
      [tenantId,input.supplierId])).rows[0];
    if (!supplier) throw new Error("Select a supplier belonging to this company.");
    const blocked = await refuseBlockedSupplier(client, tenantId, input.supplierId);
    if (blocked) throw new Error(blocked);
    supplierName=supplier.name;
  }
  const r = await client.query(
    `INSERT INTO manufacturing_plans
      (tenant_id,order_item_id,product_id,sourcing,entry_stage,supplier_name,steps,created_by,supplier_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [tenantId,itemId,productId,input.sourcing,input.entryStage,supplierName,routeSteps(input),userId,
      input.sourcing==="outsource"?input.supplierId:null]
  );
  return r.rows[0].id as string;
}
export function nextStep(events: {step_index: number; outcome: string}[], steps: string[]) {
  for (let i=0; i<steps.length; i++) {
    const last = events.filter(e => e.step_index === i).at(-1);
    if (!last || last.outcome === "fail") return i;
  }
  return steps.length;
}
export async function getOrderLineProgress(client: PoolClient, tenantId: string, orderItemId: string) {
  const plan=(await client.query("SELECT id,steps FROM manufacturing_plans WHERE tenant_id=$1 AND order_item_id=$2",
    [tenantId,orderItemId])).rows[0];
  if (!plan) return null;
  const events=(await client.query("SELECT step_index,outcome FROM manufacturing_events WHERE tenant_id=$1 AND plan_id=$2 ORDER BY recorded_at,id",
    [tenantId,plan.id])).rows;
  return {steps:plan.steps as string[], next:nextStep(events,plan.steps)};
}
export const hardwareKinds = ["hinge","screw","adhesive","sealant","slide","handle","connector","other"] as const;
export const hardwareChecks = (kind: string): string[] => [
  "Identity and specification", "Quantity", "Condition and finish", "Fit or compatibility",
  ...(["adhesive","sealant"].includes(kind) ? ["Batch and expiry", "Storage and technical instructions"] : []),
];
// Suggested inspection topics; acceptance criteria come from the approved product specification.
export const stageTopics: Record<string,string[]> = {
  supplier_qc:["Supplier report and approved specification","Product identity and quantity","Workmanship and functional checks"],
  incoming_goods:["Order and supplier identity","Transit damage and condition","Quantity and specification match"],
  raw_material:["Material species / grade and batch","Condition and defects","Moisture or material tests where specified"],
  machining:["Dimensions against drawing","Hole positions and joints","Edges and machining defects"],
  assembly_fit:["Part and hardware identification","Joint fit and alignment","Door, drawer or mechanism function","Stability as specified"],
  assembly_verify:["Assembly drawing and fit","Connections and hardware security","Function and stability verification"],
  supplier_handover:["Supplier handover record","Outstanding defects resolved","Accepted quantity and traceability"],
  inline:["First pieces match the approved drawing","Joints, assembly and hardware","Inline inspection approved with no open rework"],
  sanding:["Surface and edge preparation","Tool marks, scratches and glue residue","Profile and dimensions after sanding"],
  polishing:["Colour and sheen against approved sample","Coverage and surface defects","Drying or curing per approved instructions"],
  midline:["Process and progress records","Dimensions and assembly against approved drawing","Open defects and rework","Finish condition before final QC"],
  final:["Appearance and dimensions","Function and hardware completeness","Approved specification and test results"],
  packing:["Protection of surfaces and corners","Hardware, accessories and instructions","Carton quantity, labels and shipping marks"],
};
