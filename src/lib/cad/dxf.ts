type Pair = [number, string];
export type Shape = { kind: "line"; x: number; y: number; x2: number; y2: number } |
  { kind: "arc"; x: number; y: number; r: number; start: number; end: number };
export type DxfPreview = {
  units: string; mmPerUnit: number | null; shapes: Shape[];
  dimensions: { value: number; text: string | null }[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
  warnings: string[];
};

export function parseDxf(source: string): DxfPreview {
  if (source.startsWith("AutoCAD Binary DXF")) throw new Error("Binary DXF is not supported. Export as ASCII DXF.");
  const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
  const pairs: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    if (!Number.isInteger(code) || lines[i].trim() === "") throw new Error("Invalid ASCII DXF group code.");
    pairs.push([code, lines[i+1].trim()]);
  }
  const unitIndex = pairs.findIndex(([c,v]) => c === 9 && v === "$INSUNITS");
  const unitCode = unitIndex >= 0 ? Number(pairs[unitIndex+1]?.[1]) : 0;
  const units: Record<number, [string, number]> = { 1:["in",25.4], 2:["ft",304.8], 4:["mm",1], 5:["cm",10], 6:["m",1000], 9:["mil",0.0254], 10:["yd",914.4] };
  const unit = units[unitCode];
  const shapes: Shape[] = [], dimensions: DxfPreview["dimensions"] = [];
  const warnings = new Set<string>();
  if (!unit) warnings.add("Drawing units are missing or unsupported; measurements require review.");
  let section = "", minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const point = (x:number,y:number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    minX=Math.min(minX,x); minY=Math.min(minY,y); maxX=Math.max(maxX,x); maxY=Math.max(maxY,y);
  };
  const add = (shape: Shape) => {
    if (shapes.length >= 20000) { warnings.add("Preview limited to 20,000 shapes."); return; }
    shapes.push(shape);
    if (shape.kind === "line") { point(shape.x,shape.y); point(shape.x2,shape.y2); }
    else { point(shape.x-shape.r,shape.y-shape.r); point(shape.x+shape.r,shape.y+shape.r); }
  };
  for (let i=0; i<pairs.length;) {
    if (pairs[i][0] !== 0) { i++; continue; }
    const type=pairs[i][1]; let j=i+1;
    while (j<pairs.length && pairs[j][0]!==0) j++;
    const fields=pairs.slice(i+1,j);
    const val=(code:number) => fields.find(([c])=>c===code)?.[1];
    const num=(code:number) => val(code) === undefined ? NaN : Number(val(code));
    if (type==="SECTION") section=val(2)||"";
    else if (type==="ENDSEC") section="";
    else if (section==="ENTITIES") {
      if (type==="LINE") {
        const [x,y,x2,y2]=[num(10),num(20),num(11),num(21)];
        if ([x,y,x2,y2].every(Number.isFinite)) add({kind:"line",x,y,x2,y2});
      } else if (type==="CIRCLE" || type==="ARC") {
        const [x,y,r]=[num(10),num(20),num(40)];
        const start=type==="CIRCLE"?0:num(50), end=type==="CIRCLE"?360:num(51);
        if ([x,y,r,start,end].every(Number.isFinite) && r>0) add({kind:"arc",x,y,r,start,end});
      } else if (type==="LWPOLYLINE") {
        const pts: {x:number;y:number}[]=[];
        for (const [c,v] of fields) {
          if (c===10) pts.push({x:Number(v),y:NaN});
          if (c===20 && pts.length) pts[pts.length-1].y=Number(v);
          if (c===42 && Number(v)!==0) warnings.add("Polyline bulges are shown as straight segments.");
        }
        const line=(a:typeof pts[number],b:typeof pts[number]) => {
          if ([a.x,a.y,b.x,b.y].every(Number.isFinite)) add({kind:"line",x:a.x,y:a.y,x2:b.x,y2:b.y});
        };
        for(let k=1;k<pts.length;k++) line(pts[k-1],pts[k]);
        if ((num(70)&1) && pts.length>2) line(pts[pts.length-1],pts[0]);
      } else if (type==="DIMENSION") {
        const value=num(42);
        if ([0,1].includes(num(70) & 7)) {
          if (Number.isFinite(value) && value>=0) dimensions.push({value,text:val(1)||null});
          else warnings.add("Some dimensions lack a stored measurement.");
        }
      } else if (!["TEXT","MTEXT","POINT","SEQEND"].includes(type)) {
        warnings.add("Some entities are not rendered (for example blocks or 3D geometry).");
      }
    }
    i=j;
  }
  warnings.add("Preview is a 2D projection; bounds are approximate and are not approved dimensions.");
  return {units:unit?.[0]||"unknown",mmPerUnit:unit?.[1]??null,shapes,dimensions,
    bounds:Number.isFinite(minX)?{minX,minY,maxX,maxY}:null,warnings:[...warnings]};
}
