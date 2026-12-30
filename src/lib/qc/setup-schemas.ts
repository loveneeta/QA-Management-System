import { z } from "zod";

/** Creating and correcting use the same rules. */
export const createSamplingRuleSchema = z.object({
  stage: z.enum(["raw_material", "component", "white_goods", "inline", "midline", "final"]).default("midline"),
  name: z.string().min(1),
  ruleType: z.enum(["fixed_quantity", "percentage", "batch", "milestone", "manual"]),
  fixedQuantity: z.number().int().min(1).optional(),
  percentage: z.number().min(0.1).max(100).optional(),
  batchSampleSize: z.number().int().min(1).optional(),
  milestonePercentage: z.number().int().min(1).max(100).optional(),
  isDefault: z.boolean().default(false),
  description: z.string().optional(),
});

export const createPolishingStepSchema = z.object({
  productId: z.string().uuid().nullable().optional(),
  stepNumber: z.number().int().min(1),
  stepName: z.string().min(1),
  processType: z.enum(["sanding", "staining", "sealing", "coating", "polishing", "buffing"]).default("polishing"),
  gritOrMaterial: z.string().optional(),
  cureTimeHours: z.number().min(0).default(0),
  inspectionCriteria: z.string().min(1),
  isMandatory: z.boolean().default(true),
});
