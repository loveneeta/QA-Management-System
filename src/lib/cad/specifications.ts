import { z } from "zod";

/** Optional engineering details recorded with a drawing version (stored in product_drawings.metadata). */
export const drawingSpecificationsSchema = z.object({
  edgeProfile: z.string().trim().min(1).max(120).optional(),
  thicknessMm: z.number().finite().positive().max(10000).optional(),
  bendRadiusMm: z.number().finite().min(0).max(10000).optional(),
  bendAngleDeg: z.number().finite().min(0).max(360).optional(),
}).strict();

export type DrawingSpecifications = z.infer<typeof drawingSpecificationsSchema>;
