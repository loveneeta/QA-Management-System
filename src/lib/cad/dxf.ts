/**
 * Reads the 2D geometry of an ASCII DXF file: lines, polylines, circles, arcs, ellipses, splines, text and dimensions,
 * including anything nested in blocks. Curves are flattened to points so every shape can be drawn and measured the same way.
 */
type Pair = [number, string];
type Point = [number, number];
export type Shape = { kind: "path"; layer: string; closed: boolean; points: Point[] }
  | { kind: "text"; layer: string; x: number; y: number; height: number; angle: number; text: string };
export type DxfPreview = {
  units: string; mmPerUnit: number | null; shapes: Shape[]; layers: string[];
  dimensions: { value: number; text: string | null }[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
  warnings: string[];
};
type Entity = { type: string; fields: Pair[]; vertices: Pair[][] };
type Matrix = [number, number, number, number, number, number]; // a b c d e f, as in SVG

const MAX_SHAPES = 20000;
const MAX_POINTS = 400000;
const MAX_DEPTH = 12;
const UNITS: Record<number, [string, number]> = { 1: ["in", 25.4], 2: ["ft", 304.8], 4: ["mm", 1], 5: ["cm", 10], 6: ["m", 1000], 9: ["mil", 0.0254], 10: ["yd", 914.4] };
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const radians = (deg: number) => (deg * Math.PI) / 180;
const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const apply = (m: Matrix, [x, y]: Point): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

function readPairs(source: string): Pair[] {
  if (source.startsWith("AutoCAD Binary DXF")) throw new Error("This is a binary DXF. Save it again as an ASCII DXF.");
  if (/^AC10\d\d/.test(source)) throw new Error("This is a DWG file. Open it in your CAD program and save it as DXF or PDF.");
  const lines = source.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  const pairs: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    if (lines[i].trim() === "" || !Number.isInteger(code)) throw new Error("This file is not a readable ASCII DXF.");
    pairs.push([code, lines[i + 1].trim()]);
  }
  if (!pairs.some(([code, value]) => code === 0 && value === "SECTION")) throw new Error("This file is not a readable ASCII DXF.");
  return pairs;
}

const get = (fields: Pair[], code: number) => fields.find(([c]) => c === code)?.[1];
const num = (fields: Pair[], code: number, fallback = NaN) => { const v = get(fields, code); return v === undefined ? fallback : Number(v); };
/** Repeated coordinate pairs such as 10/20, in file order. */
function points(fields: Pair[], xCode: number, yCode: number): Point[] {
  const out: Point[] = [];
  for (const [code, value] of fields) {
    if (code === xCode) out.push([Number(value), NaN]);
    else if (code === yCode && out.length) out[out.length - 1][1] = Number(value);
  }
  return out.filter((p) => p.every(Number.isFinite));
}

function arcPoints(cx: number, cy: number, rx: number, ry: number, from: number, to: number, tilt = 0): Point[] {
  const count = Math.max(2, Math.ceil((Math.abs(to - from) / (2 * Math.PI)) * 72));
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = from + ((to - from) * i) / count, x = rx * Math.cos(t), y = ry * Math.sin(t);
    return [cx + x * Math.cos(tilt) - y * Math.sin(tilt), cy + x * Math.sin(tilt) + y * Math.cos(tilt)] as Point;
  });
}

/** A polyline segment with a bulge is an arc; bulge = tan(angle / 4). */
function bulgePoints(a: Point, b: Point, bulge: number): Point[] {
  const angle = 4 * Math.atan(bulge), chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!bulge || !Number.isFinite(bulge) || !chord) return [b];
  const radius = chord / 2 / Math.sin(angle / 2), offset = radius * Math.cos(angle / 2);
  const cx = (a[0] + b[0]) / 2 - (offset * (b[1] - a[1])) / chord, cy = (a[1] + b[1]) / 2 + (offset * (b[0] - a[0])) / chord;
  const start = Math.atan2(a[1] - cy, a[0] - cx);
  return arcPoints(cx, cy, Math.abs(radius), Math.abs(radius), start, start + angle).slice(1, -1).concat([b]);
}

function splinePoints(fields: Pair[]): Point[] {
  const control = points(fields, 10, 20), fit = points(fields, 11, 21);
  const degree = num(fields, 71, 3), knots = fields.filter(([c]) => c === 40).map(([, v]) => Number(v));
  const weights = fields.filter(([c]) => c === 41).map(([, v]) => Number(v));
  if (control.length <= degree || knots.length !== control.length + degree + 1) return fit.length ? fit : control;
  const start = knots[degree], end = knots[control.length], count = Math.min(400, Math.max(24, control.length * 8));
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = i === count ? end : start + ((end - start) * i) / count;
    let k = degree;
    while (k < control.length - 1 && t >= knots[k + 1]) k++;
    const d = Array.from({ length: degree + 1 }, (_, j) => { const n = k - degree + j, w = weights[n] ?? 1; return [control[n][0] * w, control[n][1] * w, w]; });
    for (let r = 1; r <= degree; r++) for (let j = degree; j >= r; j--) {
      const lo = knots[j + k - degree], span = knots[j + 1 + k - r] - lo, f = span ? (t - lo) / span : 0;
      d[j] = d[j].map((v, axis) => (1 - f) * d[j - 1][axis] + f * v);
    }
    return [d[degree][0] / d[degree][2], d[degree][1] / d[degree][2]] as Point;
  });
}

const plainText = (value: string) => value.replace(/\\P/g, " ").replace(/\\[A-Za-z][^;\\{}]*;/g, "").replace(/[{}]/g, "")
  .replace(/%%c/gi, "⌀").replace(/%%d/gi, "°").replace(/%%p/gi, "±").trim();

export function parseDxf(source: string): DxfPreview {
  const pairs = readPairs(source);
  const unitAt = pairs.findIndex(([c, v]) => c === 9 && v === "$INSUNITS");
  const unit = UNITS[unitAt >= 0 ? Number(pairs[unitAt + 1]?.[1]) : 0];
  const warnings = new Set<string>();
  if (!unit) warnings.add("The file does not say which units it uses, so sizes cannot be checked automatically.");

  const model: Entity[] = [], paper: Entity[] = [], hidden = new Set<string>();
  const blocks = new Map<string, { base: Point; entities: Entity[] }>();
  let section = "", block: { base: Point; entities: Entity[] } | null = null, polyline: Entity | null = null;
  for (let i = 0; i < pairs.length;) {
    if (pairs[i][0] !== 0) { i++; continue; }
    const type = pairs[i][1];
    let j = i + 1;
    while (j < pairs.length && pairs[j][0] !== 0) j++;
    const fields = pairs.slice(i + 1, j);
    i = j;
    if (type === "SECTION") { section = get(fields, 2) || ""; continue; }
    if (type === "ENDSEC") { section = ""; continue; }
    if (type === "LAYER" && section === "TABLES") {
      // Frozen, or switched off (negative colour).
      if (num(fields, 70, 0) & 1 || num(fields, 62, 7) < 0) hidden.add(get(fields, 2) || "");
      continue;
    }
    if (section !== "BLOCKS" && section !== "ENTITIES") continue;
    if (type === "BLOCK") { block = { base: [num(fields, 10, 0), num(fields, 20, 0)], entities: [] }; blocks.set(get(fields, 2) || "", block); continue; }
    if (type === "ENDBLK") { block = null; continue; }
    if (type === "VERTEX" && polyline) { polyline.vertices.push(fields); continue; }
    if (type === "SEQEND") { polyline = null; continue; }
    const entity: Entity = { type, fields, vertices: [] };
    polyline = type === "POLYLINE" ? entity : null;
    if (section === "BLOCKS") block?.entities.push(entity);
    else (num(fields, 67, 0) === 1 ? paper : model).push(entity);
  }

  const shapes: Shape[] = [], dimensions: DxfPreview["dimensions"] = [], layers = new Set<string>(), skipped = new Set<string>();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, pointCount = 0;
  const full = () => shapes.length >= MAX_SHAPES || pointCount >= MAX_POINTS;
  const emit = (matrix: Matrix, layer: string, raw: Point[], closed = false) => {
    if (full()) { warnings.add("This drawing is very large, so only part of it is shown."); return; }
    const drawn = raw.map((p) => apply(matrix, p)).filter((p) => p.every(Number.isFinite));
    if (drawn.length < 2) return;
    pointCount += drawn.length;
    for (const [x, y] of drawn) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
    layers.add(layer);
    shapes.push({ kind: "path", layer, closed, points: drawn });
  };

  const draw = (entities: Entity[], outer: Matrix, parentLayer: string, depth: number, open: Set<string>) => {
    for (const { type, fields: f, vertices } of entities) {
      if (full()) { warnings.add("This drawing is very large, so only part of it is shown."); return; }
      const own = get(f, 8) || "0", layer = own === "0" && parentLayer ? parentLayer : own;
      if (hidden.has(own) || num(f, 60, 0) === 1) continue;
      // An extrusion of -Z means the shape was drawn mirrored.
      const matrix = num(f, 230, 1) < 0 && type !== "LINE" ? multiply(outer, [-1, 0, 0, 1, 0, 0]) : outer;
      const x = num(f, 10), y = num(f, 20);
      switch (type) {
        case "LINE": emit(matrix, layer, [[x, y], [num(f, 11), num(f, 21)]]); break;
        case "CIRCLE": if (num(f, 40) > 0) emit(matrix, layer, arcPoints(x, y, num(f, 40), num(f, 40), 0, 2 * Math.PI), true); break;
        case "ARC": {
          const from = radians(num(f, 50)), to = radians(num(f, 51));
          if (num(f, 40) > 0) emit(matrix, layer, arcPoints(x, y, num(f, 40), num(f, 40), from, to > from ? to : to + 2 * Math.PI));
          break;
        }
        case "ELLIPSE": {
          const mx = num(f, 11), my = num(f, 21), major = Math.hypot(mx, my), from = num(f, 41, 0), to = num(f, 42, 2 * Math.PI);
          if (major > 0) emit(matrix, layer, arcPoints(x, y, major, major * num(f, 40, 1), from, to > from ? to : to + 2 * Math.PI, Math.atan2(my, mx)));
          break;
        }
        case "SPLINE": emit(matrix, layer, splinePoints(f), !!(num(f, 70, 0) & 1)); break;
        case "LWPOLYLINE": case "POLYLINE": {
          const flags = num(f, 70, 0);
          if (type === "POLYLINE" && flags & (16 | 64)) { skipped.add("3D mesh"); break; }
          const nodes: { p: Point; bulge: number }[] = [];
          if (type === "POLYLINE") for (const v of vertices) nodes.push({ p: [num(v, 10), num(v, 20)], bulge: num(v, 42, 0) });
          else for (const [code, value] of f) {
            if (code === 10) nodes.push({ p: [Number(value), NaN], bulge: 0 });
            else if (code === 20 && nodes.length) nodes[nodes.length - 1].p[1] = Number(value);
            else if (code === 42 && nodes.length) nodes[nodes.length - 1].bulge = Number(value);
          }
          if (nodes.length < 2) break;
          const closed = !!(flags & 1), path: Point[] = [nodes[0].p];
          for (let k = 1; k < nodes.length + (closed ? 1 : 0); k++) path.push(...bulgePoints(nodes[k - 1].p, nodes[k % nodes.length].p, nodes[k - 1].bulge));
          emit(matrix, layer, path, closed);
          break;
        }
        case "SOLID": case "TRACE": emit(matrix, layer, [[x, y], [num(f, 11), num(f, 21)], [num(f, 13, num(f, 12)), num(f, 23, num(f, 22))], [num(f, 12), num(f, 22)]], true); break;
        case "TEXT": case "MTEXT": case "ATTRIB": {
          const content = plainText(f.filter(([c]) => c === 3 || c === 1).map(([, v]) => v).join(""));
          // Aligned TEXT keeps its real position in the second point.
          const aligned = type !== "MTEXT" && (num(f, 72, 0) || num(f, 73, 0)) && Number.isFinite(num(f, 11));
          const [tx, ty] = apply(matrix, aligned ? [num(f, 11), num(f, 21)] : [x, y]);
          if (!content || !Number.isFinite(tx) || !Number.isFinite(ty)) break;
          const angle = type === "MTEXT" && Number.isFinite(num(f, 11)) ? Math.atan2(num(f, 21), num(f, 11)) : radians(num(f, 50, 0));
          layers.add(layer);
          shapes.push({ kind: "text", layer, x: tx, y: ty, text: content.slice(0, 200), height: num(f, 40, 1) * Math.hypot(matrix[2], matrix[3]),
            angle: ((angle + Math.atan2(matrix[1], matrix[0])) * 180) / Math.PI });
          break;
        }
        case "DIMENSION": {
          const value = num(f, 42);
          if ([0, 1].includes(num(f, 70, 0) & 7)) {
            if (Number.isFinite(value) && value >= 0) dimensions.push({ value, text: get(f, 1) || null });
            else warnings.add("Some dimensions have no stored measurement.");
          }
          // The visible dimension lines live in a block named by the dimension.
          const picture = blocks.get(get(f, 2) || "");
          if (picture && depth < MAX_DEPTH) draw(picture.entities, outer, layer, depth + 1, open);
          break;
        }
        case "INSERT": {
          const name = get(f, 2) || "", child = blocks.get(name);
          if (!child) { warnings.add("A block used in this drawing is missing from the file."); break; }
          if (open.has(name) || depth >= MAX_DEPTH) { warnings.add("Some nested blocks were not drawn."); break; }
          const angle = radians(num(f, 50, 0)), sx = num(f, 41, 1) || 1, sy = num(f, 42, 1) || 1;
          const columns = Math.min(200, Math.max(1, num(f, 70, 1))), rowsN = Math.min(200, Math.max(1, num(f, 71, 1)));
          const nested = new Set(open).add(name);
          for (let r = 0; r < rowsN; r++) for (let c = 0; c < columns; c++) {
            const place = multiply(multiply([1, 0, 0, 1, x, y], [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0]), [1, 0, 0, 1, c * num(f, 44, 0), r * num(f, 45, 0)]);
            draw(child.entities, multiply(multiply(matrix, place), [sx, 0, 0, sy, -sx * child.base[0], -sy * child.base[1]]), layer, depth + 1, nested);
          }
          break;
        }
        case "POINT": case "ATTDEF": case "VIEWPORT": case "VERTEX": break;
        case "HATCH": skipped.add("fill patterns"); break;
        case "3DSOLID": case "BODY": case "REGION": case "SURFACE": case "3DFACE": case "MESH": skipped.add("3D geometry"); break;
        default: skipped.add(type.toLowerCase().replaceAll("_", " "));
      }
    }
  };
  draw(model, IDENTITY, "", 0, new Set());
  if (!shapes.length) draw(paper, IDENTITY, "", 0, new Set());
  if (skipped.size) warnings.add(`Not shown: ${[...skipped].join(", ")}.`);
  // Text on its own (or a single straight line) still needs a frame to be drawn in.
  for (const s of shapes) if (s.kind === "text") { minX = Math.min(minX, s.x); minY = Math.min(minY, s.y); maxX = Math.max(maxX, s.x); maxY = Math.max(maxY, s.y); }
  return { units: unit?.[0] || "unknown", mmPerUnit: unit?.[1] ?? null, shapes, layers: [...layers].sort(), dimensions,
    bounds: Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null, warnings: [...warnings] };
}
