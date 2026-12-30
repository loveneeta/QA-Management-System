"use client";

import React from "react";

export interface StageMetricItem {
  stage: string;
  inspectionsCount: number;
  inspectedQty: number;
  acceptedQty: number;
  reworkQty: number;
  rejectedQty: number;
}

/** Whole-number axis ticks from 0, with no repeated labels on small counts. */
function axisTicks(max: number, target = 4): number[] {
  const rough = Math.max(1, max / target);
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) || rough;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}

export interface DonutSlice {
  label: string;
  value: number;
  color: string;
}

export interface TrendPoint {
  label: string;
  value: number;
  secondary?: number;
}

export function StageBarChart({ data }: { data: StageMetricItem[] }) {
  if (!data.length) {
    return <p className="py-10 text-center text-xs text-qa-muted">No stage inspection data recorded yet.</p>;
  }
  const ticks = axisTicks(Math.max(1, ...data.map((d) => Math.max(d.inspectedQty, d.acceptedQty + d.reworkQty + d.rejectedQty))));
  const maxVal = ticks[ticks.length - 1];
  const chartH = 150;
  const barW = 28;
  const gap = 22;
  const leftPad = 34;
  const totalW = Math.max(320, leftPad + data.length * (barW + gap) + 16);

  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${totalW} ${chartH + 44}`} className="h-52 w-full min-w-[300px]" role="img" aria-label="Inspections by stage chart">
        {ticks.map((t) => {
          const y = 12 + chartH * (1 - t / maxVal);
          return (
            <g key={t}>
              <line x1={leftPad} y1={y} x2={totalW - 8} y2={y} stroke="#e6ebf2" strokeWidth="1" />
              <text x={leftPad - 6} y={y + 3} textAnchor="end" fontSize="9.5" fill="#64748b">
                {t}
              </text>
            </g>
          );
        })}
        {data.map((item, idx) => {
          const x = leftPad + 10 + idx * (barW + gap);
          const total = item.inspectedQty;
          const accH = (item.acceptedQty / maxVal) * chartH;
          const rwH = (item.reworkQty / maxVal) * chartH;
          const rejH = (item.rejectedQty / maxVal) * chartH;
          const undecided = Math.max(0, total - item.acceptedQty - item.reworkQty - item.rejectedQty);
          const undH = (undecided / maxVal) * chartH;
          const baseY = 12 + chartH;
          const label = item.stage.replaceAll("_", " ").slice(0, 10);
          return (
            <g key={item.stage}>
              <title>{`${item.stage}: ${total} inspected (${item.acceptedQty} accepted, ${item.reworkQty} rework, ${item.rejectedQty} rejected, ${undecided} undecided)`}</title>
              <rect x={x} y={baseY - accH} width={barW} height={Math.max(0, accH)} fill="#1f1f1f" />
              <rect x={x} y={baseY - accH - rwH} width={barW} height={Math.max(0, rwH)} fill="#f59e0b" />
              <rect x={x} y={baseY - accH - rwH - rejH} width={barW} height={Math.max(0, rejH)} fill="#ef4444" />
              <rect x={x} y={baseY - accH - rwH - rejH - undH} width={barW} height={undH} fill="#cbd5e1" />
              <text x={x + barW / 2} y={baseY + 14} textAnchor="middle" fontSize="9.5" fill="#334155">
                {label}
              </text>
              <text x={x + barW / 2} y={baseY - accH - rwH - rejH - undH - 4} textAnchor="middle" fontSize="9" fontWeight="600" fill="#1e293b">
                {total}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex flex-wrap items-center justify-center gap-4 text-[11px] text-qa-muted">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 bg-blue-500 inline-block" />Accepted</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 bg-amber-500 inline-block" />Rework</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 bg-red-500 inline-block" />Rejected</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 bg-slate-300 inline-block" />Undecided</span>
      </div>
    </div>
  );
}

export function StatusDonutChart({ slices, centerLabel }: { slices: DonutSlice[]; centerLabel?: string }) {
  const nonZero = slices.filter((s) => s.value > 0);
  const total = nonZero.reduce((sum, s) => sum + s.value, 0);
  if (total === 0) {
    return <p className="py-10 text-center text-xs text-qa-muted">No active records to chart.</p>;
  }

  const r = 52;
  const c = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:justify-center">
      <svg viewBox="0 0 140 140" className="h-36 w-36 shrink-0" role="img" aria-label="Status distribution chart">
        <circle cx="70" cy="70" r={r} fill="none" stroke="#e2e8f0" strokeWidth="18" />
        {nonZero.map((slice) => {
          const dash = (slice.value / total) * c;
          const el = (
            <circle
              key={slice.label}
              cx="70"
              cy="70"
              r={r}
              fill="none"
              stroke={slice.color}
              strokeWidth="18"
              strokeDasharray={`${dash} ${c - dash}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 70 70)"
            >
              <title>{`${slice.label}: ${slice.value}`}</title>
            </circle>
          );
          offset += dash;
          return el;
        })}
        <text x="70" y="67" textAnchor="middle" fontSize="18" fontWeight="700" fill="#0f172a">
          {total}
        </text>
        <text x="70" y="82" textAnchor="middle" fontSize="9.5" fill="#64748b">
          {centerLabel || "Total"}
        </text>
      </svg>
      <div className="grid w-full max-w-[210px] gap-1.5 text-xs">
        {slices.map((slice) => (
          <div key={slice.label} className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 truncate text-qa-text">
              <span className="h-2.5 w-2.5 shrink-0 inline-block" style={{ backgroundColor: slice.color }} />
              <span className="truncate">{slice.label}</span>
            </span>
            <strong className="erp-num text-qa-navy">{slice.value}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TrendAreaChart({ points }: { points: TrendPoint[] }) {
  if (!points.length) {
    return <p className="py-10 text-center text-xs text-qa-muted">No recent trend points available.</p>;
  }
  const w = 540;
  const h = 140;
  const padL = 32;
  const padB = 26;
  const padT = 14;
  const usableW = w - padL - 16;
  const usableH = h - padT - padB;
  const ticks = axisTicks(Math.max(1, ...points.map((p) => p.value)), 3);
  const maxV = ticks[ticks.length - 1];

  const coords = points.map((p, i) => {
    const x = padL + (points.length === 1 ? usableW / 2 : (i / (points.length - 1)) * usableW);
    const y = padT + usableH - (p.value / maxV) * usableH;
    return { x, y, ...p };
  });

  const linePath = coords.map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${padT + usableH} L${coords[0].x.toFixed(1)},${padT + usableH} Z`;

  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${w} ${h}`} className="h-40 w-full min-w-[320px]" role="img" aria-label="Inspection activity trend">
        {ticks.map((t) => {
          const y = padT + usableH * (1 - t / maxV);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={w - 10} y2={y} stroke="#e6ebf2" strokeWidth="1" />
              <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="9.5" fill="#64748b">
                {t}
              </text>
            </g>
          );
        })}
        <path d={areaPath} fill="rgba(56, 189, 248, 0.24)" />
        <path d={linePath} fill="none" stroke="#6b6b6b" strokeWidth="2.2" />
        {coords.map((pt) => (
          <g key={pt.label}>
            <circle cx={pt.x} cy={pt.y} r="3.5" fill="#4d4d4d" stroke="#fff" strokeWidth="1.2">
              <title>{`${pt.label}: ${pt.value}`}</title>
            </circle>
            <text x={pt.x} y={h - 6} textAnchor="middle" fontSize="9" fill="#475569">
              {pt.label}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
