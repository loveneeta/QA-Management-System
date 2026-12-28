/** Large order lines are made and checked in lots, so one bad batch never holds up or hides in the rest. */
export const MAX_LOTS = 500;
export const SUGGESTED_LOT = 5000;
/** Lines above this are offered lots by default, because one inspection covers at most this many pieces. */
export const LOTS_FROM = 10000;

export function planLots(quantity: number, lotSize?: number | null, batch?: string | null): { quantity: number; batchNumber: string | null }[] {
  if (!lotSize || lotSize >= quantity) return [{ quantity, batchNumber: batch || null }];
  const count = Math.ceil(quantity / lotSize), width = Math.max(3, String(count).length), prefix = (batch || "LOT").slice(0, 90);
  return Array.from({ length: count }, (_, i) => ({ quantity: i === count - 1 ? quantity - lotSize * (count - 1) : lotSize, batchNumber: `${prefix}-${String(i + 1).padStart(width, "0")}` }));
}
