/** The usual areas of a wood and iron furniture factory, offered as a start. Everything can be renamed or switched off. */
export const STARTER_FLOORS: { code: string; name: string; description: string; departments: [code: string, name: string][] }[] = [
  { code: "WOOD", name: "Wood store and seasoning", description: "Timber arrives, dries and is checked", departments: [["WOOD-STORE", "Raw material"]] },
  { code: "MACH", name: "Machining and carving", description: "Cutting, shaping, drilling and carving", departments: [["CUTTING", "Cutting and drilling"], ["CARVING", "Carving"]] },
  { code: "METAL", name: "Metal work", description: "Iron frames, welding and coating", departments: [["WELDING", "Welding and grinding"], ["COATING", "Coating"]] },
  { code: "ASSM", name: "Assembly", description: "Parts are joined and fitted", departments: [["JOINERY", "Joinery and fitting"]] },
  { code: "FINI", name: "Sanding and polishing", description: "Surface, colour and finish", departments: [["SANDING", "Sanding"], ["POLISHING", "Polishing"]] },
  { code: "PACK", name: "Packing and dispatch", description: "Final check, packing and loading", departments: [["PACKING", "Packing"], ["DISPATCH", "Dispatch"]] },
];

const KEY = "qa-floor";
/** The floor to offer first: the only one there is, or the one this person chose last on this device. */
export function usualFloor(floors: { id: string }[]): string {
  if (floors.length === 1) return floors[0].id;
  try { const last = window.localStorage.getItem(KEY); return floors.some((f) => f.id === last) ? last! : ""; } catch { return ""; }
}
export function rememberFloor(id: string) { try { if (id) window.localStorage.setItem(KEY, id); } catch { /* Private browsing: choose again next time. */ } }
