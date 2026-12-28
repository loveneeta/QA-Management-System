import { z } from "zod";

export const qcStages = ["raw_material","component","white_goods","inline","midline","final"] as const;
export const STAGE_NAMES: Record<(typeof qcStages)[number], string> = { raw_material: "Raw material", component: "Components", white_goods: "White goods", inline: "Inline", midline: "Midline", final: "Final" };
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

/** What matters on each kind of product. The first match wins, so the more specific kinds come first. */
const FAMILIES: { match: RegExp; checks: string[]; surface: string }[] = [
  { match: /lamp|light|lantern|chandelier/, checks: ["Lights up and switches correctly", "Cable, plug and holder are safe and undamaged", "Stands or hangs straight and firm"], surface: "Finish and shade free of marks" },
  { match: /mouse|electronic|charger|speaker|tech/, checks: ["Switches on and works as intended", "Buttons, ports and joints fit without gaps", "Battery or cable is safe and undamaged"], surface: "Casing free of scratches and marks" },
  { match: /clock/, checks: ["Runs and keeps time", "Hands or display clear and aligned", "Hangs or stands straight"], surface: "Face and frame free of marks" },
  { match: /mug|cup|bottle|drink|ceramic|glass|container|bowl|plate|jar|kitchen|cook/, checks: ["No cracks, chips or sharp edges", "Lid, seal or base fits and does not leak", "Clean and safe for food contact"], surface: "Glaze, print or coating even" },
  { match: /textile|bag|apparel|cloth|cotton|wool|cushion|rug|mat|beanie|hat|fabric|curtain/, checks: ["Stitching and seams complete and secure", "No holes, stains or pulled threads", "Shape and size match the approved sample"], surface: "Colour and print even and correct" },
  { match: /chair|stool|bench|seat|sofa/, checks: ["Seat and back alignment", "Leg joints firm, no wobble", "Holds weight safely"], surface: "Surface smooth, finish and colour even" },
  { match: /table|desk/, checks: ["Top flat, edges clean", "Legs firm, stands level", "Holds weight safely"], surface: "Surface smooth, finish and colour even" },
  { match: /cabinet|wardrobe|storage|dresser|drawer|shelf|sideboard|bookcase|organi[sz]er/, checks: ["Doors, drawers or shelves move and align", "Hinges, handles and fixings secure", "Stands or hangs square and firm"], surface: "Surface smooth, finish and colour even" },
  { match: /bed/, checks: ["Rails and slats fit and lock", "Joints firm, no movement or noise", "Holds weight safely"], surface: "Surface smooth, finish and colour even" },
  { match: /iron|metal|steel|brass|wrought/, checks: ["Welds complete, ground and smooth", "No sharp edges or burrs", "Stands square and firm"], surface: "Coating even, no rust or bare spots" },
  { match: /decor|art|statue|sculpture|frame|mirror|vase|gift|candle/, checks: ["Shape and detail match the approved sample", "No cracks, chips or loose parts", "Stands or hangs firm"], surface: "Finish and colour even" },
  { match: /wood|furniture|teak|oak/, checks: ["Joints tight and flush", "Stands square and firm", "Hardware complete and secure"], surface: "Surface smooth, finish and colour even" },
];
const GENERAL = { checks: ["Parts fit and align", "Works as intended", "No damage or loose parts"], surface: "Finish and colour even" };

/**
 * Checks for a product that has no approved checklist yet, chosen by what the product is.
 * `product` is its name and category. A manager should approve a checklist for each product or category.
 */
export function suggestedChecks(product: string, stage: string): string[] {
  const text = product.toLowerCase(), family = FAMILIES.find((f) => f.match.test(text)) || GENERAL;
  if (stage === "raw_material") return ["Material and grade match the specification", "No visible defects or damage", "Batch or lot number recorded"];
  if (stage === "component") return ["Parts match the drawing", "Edges and machining clean", "Holes, joints and fittings match"];
  if (stage === "inline") return ["First piece matches the drawing or approved sample", ...family.checks, family.surface];
  if (stage === "midline") return ["Matches the approved first piece", ...family.checks, family.surface];
  return [...family.checks, family.surface, "Clean, with all parts and fixings included", "Meets the customer's requirements"];
}
