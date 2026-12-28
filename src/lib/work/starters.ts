/** The usual work of a wood, iron and marble factory, offered as a start. Everything can be renamed, reordered or switched off. */
type Starter = { grp: string; name: string; checks: string[]; outside?: boolean };
export const STARTER_WORK: Starter[] = [
  { grp: "Wood", name: "Cutting", checks: ["Size as in the drawing", "No cracks, knots or warping"] }, { grp: "Wood", name: "Planing", checks: ["Flat and even", "Thickness as in the drawing"] }, { grp: "Wood", name: "Joinery", checks: ["Joints tight, glue clean", "Square and level"] },
  { grp: "Wood", name: "Carving", checks: ["Pattern matches the sample", "Clean edges, no broken detail"] }, { grp: "Wood", name: "Sanding", checks: ["Smooth, no tool marks or scratches", "No glue left on the surface"] }, { grp: "Wood", name: "Staining", checks: ["Colour matches the sample", "Even, no patches"] }, { grp: "Wood", name: "Polishing", checks: ["Shine matches the sample", "No drips, dust or bare spots", "Fully dry"] },
  { grp: "Iron", name: "Cutting and bending", checks: ["Size and angle as in the drawing", "No sharp ends"] }, { grp: "Iron", name: "Welding", checks: ["Welds complete, no gaps", "Frame square and level"] }, { grp: "Iron", name: "Grinding", checks: ["Welds smooth", "No sharp edges or spatter"] }, { grp: "Iron", name: "Rust cleaning", checks: ["No rust, oil or dust"] }, { grp: "Iron", name: "Powder coating", checks: ["Colour matches the sample", "Even, no bare spots or bubbles"], outside: true },
  { grp: "Marble", name: "Slab cutting", checks: ["Size as in the drawing", "No cracks", "Colour and veins match"] }, { grp: "Marble", name: "Edge work", checks: ["Edge shape as in the drawing", "No chips"] }, { grp: "Marble", name: "Honing", checks: ["Flat and even"] }, { grp: "Marble", name: "Polishing", checks: ["Even shine", "No scratches or stains"] }, { grp: "Marble", name: "Sealing", checks: ["Sealed everywhere", "Water does not soak in"] },
  { grp: "Common", name: "Assembly", checks: ["Parts fit without force", "Stands firm, no wobble", "All fixings tight"] },
];
type Preset = { name: string; parts: { name: string; whole?: boolean; steps: [grp: string, name: string][] }[] };
const w = (...n: string[]) => n.map((x) => ["Wood", x] as [string, string]), iron = ["Cutting and bending", "Welding", "Grinding", "Rust cleaning", "Powder coating"].map((x) => ["Iron", x] as [string, string]), marble = ["Slab cutting", "Edge work", "Honing", "Polishing", "Sealing"].map((x) => ["Marble", x] as [string, string]), join: [string, string][] = [["Common", "Assembly"]];
export const PRESETS: Preset[] = [
  { name: "Wood", parts: [{ name: "Whole product", whole: true, steps: [...w("Cutting", "Planing", "Joinery"), ...join, ...w("Sanding", "Staining", "Polishing")] }] },
  { name: "Iron", parts: [{ name: "Whole product", whole: true, steps: iron }] },
  { name: "Marble", parts: [{ name: "Whole product", whole: true, steps: marble }] },
  { name: "Wood and iron", parts: [{ name: "Wooden top", steps: w("Cutting", "Planing", "Joinery", "Sanding", "Staining", "Polishing") }, { name: "Iron legs", steps: iron }, { name: "Whole product", whole: true, steps: join }] },
  { name: "Marble and iron", parts: [{ name: "Marble top", steps: marble }, { name: "Iron legs", steps: iron }, { name: "Whole product", whole: true, steps: join }] },
  { name: "Marble and wood", parts: [{ name: "Marble top", steps: marble }, { name: "Wooden base", steps: w("Cutting", "Planing", "Joinery", "Sanding", "Staining", "Polishing") }, { name: "Whole product", whole: true, steps: join }] },
];
