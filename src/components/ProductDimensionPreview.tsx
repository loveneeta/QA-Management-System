type Dimension = number | string | null | undefined;

export function ProductDimensionPreview({ sku, length, width, height, tolerance }: {
  sku: string; length: Dimension; width: Dimension; height: Dimension; tolerance: Dimension;
}) {
  const positive = (v: Dimension) => v != null && v !== "" && Number.isFinite(Number(v)) && Number(v) > 0;
  const valid = positive(length) && positive(width) && positive(height);
  const l = Number(length), w = Number(width), h = Number(height);
  const scale = valid ? Math.min(190 / l, 95 / w, 95 / h) : 1;
  const view = (label: string, vertical: number) => {
    const rw = l * scale, rh = vertical * scale;
    const x = (280 - rw) / 2, y = 18 + (95 - rh) / 2;
    return <div className="rounded-lg border border-slate-200 bg-white p-2">
      <p className="text-xs font-semibold text-slate-700">{label}</p>
      <svg viewBox="0 0 280 150" role="img" aria-label={`${label}: ${l} by ${vertical} millimeters`} className="w-full">
        <rect x={x} y={y} width={rw} height={rh} fill="#e0edff" stroke="#285ba7" strokeWidth="1.5" />
        <g stroke="#52647b" strokeWidth="1" fill="none">
          <path d={`M ${x} ${y+rh+3} V 129 M ${x+rw} ${y+rh+3} V 129 M ${x} 125 H ${x+rw}`} />
          <path d={`M ${x-3} ${y} H ${x-13} M ${x-3} ${y+rh} H ${x-13} M ${x-10} ${y} V ${y+rh}`} />
        </g>
        <g fill="#334155" fontSize="10" textAnchor="middle">
          <text x="140" y="141">{l} mm</text>
          <text transform={`translate(${x-15} ${y+rh/2}) rotate(-90)`}>{vertical} mm</text>
        </g>
      </svg>
    </div>;
  };
  return <section className="rounded-xl border border-qa-border bg-qa-bg p-4 space-y-3">
    <div>
      <h3 className="font-bold text-qa-navy">Product dimension preview</h3>
      <p className="text-xs text-qa-muted">Schematic for {sku} using catalog dimensions. Not a manufacturing drawing.</p>
    </div>
    {valid ? <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{view("Top · length × width", w)}{view("Front · length × height", h)}</div>
      : <p className="text-sm text-qa-muted">Add length, width and height to display the preview.</p>}
    <p className="text-xs text-qa-muted">Catalog tolerance: {tolerance != null && tolerance !== "" ? `±${tolerance} mm` : "Not specified"}. Use the uploaded drawing for approved geometric tolerances and datums.</p>
  </section>;
}
