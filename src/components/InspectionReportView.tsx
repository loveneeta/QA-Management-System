"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ChevronLeft, FileDown, Printer } from "lucide-react";
import { CadViewer } from "@/components/CadViewer";
import { EvidenceViewerModal, type EvidenceItem } from "@/components/EvidenceViewerModal";
import { ProductPhoto } from "@/components/ProductPhoto";
import type { InspectionReport } from "@/lib/qc/inspection-report";

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "Not recorded");
const OUTCOME = { pending: "", accepted: "good", rework: "repair", rejected: "scrap" } as const;

export function InspectionReportView({ id }: { id: string }) {
  const [report, setReport] = useState<InspectionReport | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [evidence, setEvidence] = useState<EvidenceItem[]>([]);
  const [viewing, setViewing] = useState<EvidenceItem | null>(null);
  useEffect(() => {
    const controller = new AbortController(); setError("");
    fetch(`/api/qc/inspections/${id}/report`, { signal: controller.signal, cache: "no-store" }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); setReport(d.report); }).catch((e) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "The report could not be opened."); });
    fetch(`/api/qc/evidence?inspectionId=${id}`, { signal: controller.signal }).then(async (r) => { if (r.ok) setEvidence((await r.json()).evidence || []); }).catch(() => {});
    return () => controller.abort();
  }, [id, attempt]);
  if (error) return <main className="space-y-4"><Link href={`/qc/inspection/${id}`} className="back-link"><ChevronLeft size={15}/>Inspection</Link><p role="alert" className="alert is-error">{error} <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>Try again</button></p></main>;
  if (!report) return <main><p role="status">Preparing report…</p></main>;

  const r = report, pdf = `/api/qc/inspections/${id}/report?format=pdf`, photo = (photoId: string) => `/api/qc/evidence/${photoId}/view?variant=watermarked`;
  const pins = r.defects.filter((d) => d.x !== null && d.y !== null).map((d) => ({ key: String(d.no), x: d.x!, y: d.y!, label: String(d.no), title: `Piece ${d.piece}: ${d.description}` }));
  const shown = new Set(r.defects.map((d) => d.photoId)), rest = r.photos.filter((p) => !shown.has(p.id));
  const facts: [string, string | null][] = [["Order", `${r.order.number}, ${r.order.quantity} pieces`], ["Customer", r.order.customer], ["Batch", r.order.batch], ["Size", r.product.size], ["Material", [r.product.material, r.product.finish].filter(Boolean).join(", ") || null],
    ["Drawing", r.drawing ? `${r.drawing.number} ${r.drawing.version}` : "None"], ["Produced", r.order.progress === null ? null : `${r.order.progress}% at the time`], ["Inspector", r.inspector], ["Place", r.place], ["Submitted", when(r.submittedAt)]];
  const open = (photoId: string) => { const e = evidence.find((x) => x.id === photoId); if (e) setViewing(e); };
  const wide = r.totals.inspected > 24;
  return <main className="report print-page">
    <div className="toolbar no-print"><Link href={`/qc/inspection/${id}`} className="back-link"><ChevronLeft size={15}/>Inspection</Link>
      <div className="actions"><button type="button" className="btn" onClick={() => window.print()}><Printer size={16}/>Print</button><a className="btn" href={pdf} target="_blank" rel="noreferrer">View PDF</a><a className="btn is-primary" href={`${pdf}&download=1`}><FileDown size={16}/>Download PDF</a></div></div>
    <article className="report-sheet">
      <header className="report-head"><div><p>{r.company.name}</p><h1>{r.stageName} report</h1>{r.reinspection && <p>Reinspection after repair</p>}</div><strong>{r.number}</strong></header>
      <div className="report-top"><ProductPhoto productId={r.product.id} name={r.product.name} size="lg"/><div><h2>{r.product.name}</h2><p className="hint">{r.product.sku}</p><dl className="facts">{facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></div></div>
      <p className={`report-verdict is-${r.verdict.tone}`}><strong>{r.verdict.label}</strong><span>{r.verdict.text}</span></p>
      {r.sample && <p className="alert">Sample of {r.totals.inspected} for a lot of {r.sample.lotSize.toLocaleString("en-IN")}, {r.sample.level.toLowerCase()} limits. Critical {r.sample.found.critical} (0 allowed), major {r.sample.found.major} ({r.sample.limits.major} allowed), minor {r.sample.found.minor} ({r.sample.limits.minor} allowed).{r.sample.correction ? ` Since the last sample: ${r.sample.correction}` : ""}</p>}
      <dl className="stats"><div><dt>Pieces checked</dt><dd>{r.totals.inspected}</dd></div><div className="is-good"><dt>Good</dt><dd>{r.totals.accepted}</dd></div><div className="is-fix"><dt>To repair</dt><dd>{r.totals.rework}</dd></div><div className="is-late"><dt>Scrap</dt><dd>{r.totals.rejected}</dd></div></dl>

      <section><h2>Checks</h2>{!r.checks.length ? <p className="hint">No checks were recorded.</p> : <div className="report-table" tabIndex={0} role="region" aria-label="Checks by piece"><table>
        <thead><tr><th scope="col">Check</th>{wide ? <><th scope="col">Passed</th><th scope="col">Failed</th><th scope="col">Failed pieces</th></> : r.outcomes.map((o, n) => <th key={n} scope="col" className={`is-${o}`}>{n + 1}<small>{OUTCOME[o]}</small></th>)}</tr></thead>
        <tbody>{r.checks.map((c) => <tr key={c.name}><th scope="row">{c.name}{c.target && <small>Target {c.target}</small>}</th>{wide ? <><td>{c.cells.filter((x) => x.result === "pass").length}</td><td className={c.failed ? "is-fail" : undefined}>{c.failed}</td><td>{c.cells.filter((x) => x.result === "fail").map((x) => x.piece).join(", ") || "None"}</td></>
          : r.outcomes.map((_, n) => { const cell = c.cells.find((x) => x.piece === n + 1); return <td key={n} className={cell?.result === "fail" ? "is-fail" : cell?.result === "na" ? "is-na" : undefined}>{cell?.text || ""}{cell?.result === "fail" && cell.text !== "Fail" && <span className="sr-only"> failed</span>}</td>; })}</tr>)}</tbody></table></div>}
        {r.checks.some((c) => c.notes.length) && <ul className="report-notes">{r.checks.flatMap((c) => c.notes.map((n) => <li key={c.name + n}><strong>{c.name}.</strong> {n}</li>))}</ul>}</section>

      <section><h2>Defects{r.defects.length ? ` (${r.defects.length})` : ""}</h2>
        {!r.defects.length ? <p>None found.</p> : <div className={r.drawing && pins.length ? "report-defects" : undefined}>
          <ol className="report-defect-list">{r.defects.map((d) => <li key={d.no}>{d.photoId ? <button type="button" onClick={() => open(d.photoId!)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo(d.photoId)} alt={`Defect ${d.no}, piece ${d.piece}`}/></button> : <span className="no-photo">No photo</span>}
            <div><strong><span className="defect-no">{d.no}</span> Piece {d.piece}: {d.category}</strong><p>{d.description}</p><small>{d.severity} · {d.action}</small></div></li>)}</ol>
          {r.drawing && pins.length > 0 && <CadViewer url={`/api/products/${r.product.id}/drawings/${r.drawing.id}/view`} fileName={r.drawing.fileName} mimeType={r.drawing.mimeType} title={`${r.product.name}, defects marked`} pins={pins}/>}</div>}</section>

      {rest.length > 0 && <section><h2>Photos</h2><ul className="report-photos">{rest.map((p) => <li key={p.id}><button type="button" onClick={() => open(p.id)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photo(p.id)} alt={p.caption || "Inspection photo"} loading="lazy"/></button><small>{p.caption || "Photo"}</small></li>)}</ul></section>}
      {r.tests.length > 0 && <section><h2>Product tests</h2><ul className="report-notes">{r.tests.map((t) => <li key={t.code}><strong>{t.title}:</strong> {t.result === "na" ? "N/A" : t.result}{t.value && `, ${t.value}`}{t.note && `. ${t.note}`}</li>)}</ul></section>}
      {r.followUp.length > 0 && <section><h2>Follow-up</h2><ul className="report-notes">{r.followUp.map((f) => <li key={f.number}><strong>{f.kind} {f.number}:</strong> {f.quantity} {f.quantity === 1 ? "piece" : "pieces"}, {f.status}</li>)}</ul></section>}
      <section><h2>Signatures</h2><div className="report-signs"><div><small>Inspected by</small><strong>{r.inspector || "Not recorded"}</strong><p>Submitted the inspection</p><small>{when(r.submittedAt)}</small></div>
        {r.signatures.map((s) => <div key={s.at}><small>Decided by</small><strong>{s.name}</strong><p>{s.meaning}{s.reason && `. ${s.reason}`}</p><small>{when(s.at)}</small></div>)}
        {!r.decided && <div className="is-open"><small>Decided by</small><strong>Not signed yet</strong><p>A QA manager still has to decide.</p></div>}</div></section>
    </article>
    {viewing && <EvidenceViewerModal evidence={viewing} onClose={() => setViewing(null)}/>}
  </main>;
}
