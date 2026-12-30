/** Parts of a product an inspector can mark on the drawing. */
export const AREAS = { panel: "Panel", component: "Component", edge: "Edge", joint: "Joint", surface: "Surface", hardware: "Hardware" } as const;
export type Mark = { id: string; piece_number: number; area: keyof typeof AREAS; x: number; y: number; note: string | null };
