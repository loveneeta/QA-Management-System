import { z } from "zod";

export const qcStages = ["raw_material","component","white_goods","inline","midline","final"] as const;
export const checklistItem = z.object({
  name: z.string().trim().min(2).max(220),
  type: z.enum(["checklist","measurement"]).default("checklist"),
  unit: z.string().trim().max(20).optional(),
  nominal: z.number().finite().optional(),
  tolerance: z.number().finite().nonnegative().optional(),
}).refine(v => v.type !== "measurement" || !!v.unit, "Measurements require a unit.")
  .refine(v => v.tolerance === undefined || v.nominal !== undefined, "A tolerance requires a nominal value.");
export const checklistInput = z.object({
  categoryId: z.string().uuid(), productId: z.string().uuid().optional(),
  stage: z.enum(qcStages), reference: z.string().trim().min(2).max(300),
  items: z.array(checklistItem).min(1).max(50),
});

// Draft suggestions only. QA must edit and publish against an approved reference.
export function suggestedChecks(category:string, stage:string):string[] {
  const name=category.toLowerCase();
  const family=/chair|stool|bench|seat/.test(name)
    ? ["Seat and back alignment","Leg joints and stability"]
    : /table|desk/.test(name)
    ? ["Top surface and edge condition","Leg attachment and stability"]
    : /cabinet|wardrobe|storage|dresser/.test(name)
    ? ["Door and drawer movement","Hardware alignment and cabinet stability"]
    : ["Component fit and alignment","Function against approved specification"];
  if(stage==="raw_material")return ["Material identity and grade","Surface condition and visible defects","Batch and specification reference"];
  if(stage==="component")return ["Component identity and dimensions against drawing","Edges and machining condition","Joint and fitting compatibility"];
  if(stage==="inline")return ["First piece against approved drawing","Workmanship and assembly fit",...family];
  if(stage==="midline")return ["Progress and sample reference","Open defects and rework",...family];
  return [...family,"Surface finish and colour","Hardware completeness","Identification and packing requirements"];
}
