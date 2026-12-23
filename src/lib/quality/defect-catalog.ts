// General defect names; these do not define engineering acceptance limits.
export const STANDARD_DEFECTS = [
  { code: "STD-MATERIAL", category: "Material", label: "Material defects", examples: "Cracks, contamination, wrong material" },
  { code: "STD-DIMENSION", category: "Dimensional", label: "Dimensional defects", examples: "Incorrect length, width or thickness" },
  { code: "STD-SURFACE", category: "Surface", label: "Surface defects", examples: "Scratches, dents, chips or stains" },
  { code: "STD-FINISH", category: "Finish", label: "Finish defects", examples: "Uneven polish, peeling or color mismatch" },
  { code: "STD-STRUCTURE", category: "Structural", label: "Structural defects", examples: "Weak joints, loose fittings or deformation" },
  { code: "STD-ASSEMBLY", category: "Assembly", label: "Assembly defects", examples: "Missing parts, gaps or misalignment" },
  { code: "STD-HARDWARE", category: "Hardware", label: "Hardware defects", examples: "Faulty hinges, loose screws or locks" },
  { code: "STD-EDGE", category: "Edges & Bends", label: "Edge and bend defects", examples: "Sharp edges, irregular curves or bends" },
  { code: "STD-PACKAGING", category: "Packaging", label: "Packaging defects", examples: "Damaged packaging or missing labels" },
  { code: "STD-DOCUMENT", category: "Documentation", label: "Documentation defects", examples: "Wrong SKU, drawing mismatch or missing records" },
] as const;

export function withStandardDefects(rows: { code: string; label: string; category: string; active: boolean }[]) {
  const codes = new Set(rows.map(row => row.code));
  return [...rows, ...STANDARD_DEFECTS.filter(item => !codes.has(item.code)).map(item => ({ ...item, active: true }))]
    .sort((a, b) => a.label.localeCompare(b.label));
}
