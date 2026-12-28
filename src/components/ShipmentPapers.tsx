"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Dialog } from "@/components/Dialog";
import { RecordForm, sendJson } from "@/components/RecordForm";

type Carton = { cartons: number; perCarton: number; grossKg?: number | null; size?: string | null };
export type PaperShipment = { id: string; shipment_number: string; quantity_shipped: number; carrier_name: string; waybill_or_tracking?: string | null; destination_address?: string | null; notes?: string | null; packing?: { cartons?: Carton[]; vehicle?: string | null; driver?: string | null } | null };
/** Printing and correcting the papers of one shipment. */
export function ShipmentPapers({ shipment: s, canEdit, onSaved }: { shipment: PaperShipment; canEdit: boolean; onSaved: () => void }) {
  const [open, setOpen] = useState<"details" | "cartons" | null>(null);
  const [rows, setRows] = useState<{ key: number; cartons: string; perCarton: string; grossKg: string; size: string }[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const url = `/api/dispatch/shipments/${s.id}`, packed = rows.reduce((n, r) => n + Number(r.cartons || 0) * Number(r.perCarton || 0), 0);
  const change = (key: number, patch: object) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  async function save() { setBusy(true); setError(""); try { await sendJson(url, "PATCH", { packing: rows.map((r) => ({ cartons: Number(r.cartons), perCarton: Number(r.perCarton), grossKg: r.grossKg ? Number(r.grossKg) : null, size: r.size || null })) }); setOpen(null); onSaved(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  return <div className="paper-actions"><a className="link" href={`${url}/document`} target="_blank" rel="noreferrer">Delivery note</a><a className="link" href={`${url}/document?type=packing`} target="_blank" rel="noreferrer">Packing list</a>
    {canEdit && <><button type="button" className="link" onClick={() => { setError(""); setRows((s.packing?.cartons?.length ? s.packing.cartons : [{ cartons: 1, perCarton: s.quantity_shipped } as Carton]).map((c, key) => ({ key, cartons: String(c.cartons), perCarton: String(c.perCarton), grossKg: c.grossKg ? String(c.grossKg) : "", size: c.size || "" }))); setOpen("cartons"); }}>Cartons</button><button type="button" className="link" onClick={() => setOpen("details")}>Edit</button></>}
    {open === "details" && <RecordForm title={`Edit ${s.shipment_number}`} onClose={() => setOpen(null)} note={<p className="hint">The number of pieces cannot change, because they have already left.</p>} fields={[{ name: "carrierName", label: "Carrier", required: true, maxLength: 200, value: s.carrier_name }, { name: "waybillOrTracking", label: "Waybill or tracking", maxLength: 200, value: s.waybill_or_tracking }, { name: "destinationAddress", label: "Deliver to", type: "textarea", maxLength: 1000, value: s.destination_address }, { name: "notes", label: "Notes", type: "textarea", maxLength: 2000, value: s.notes }]} save={async (v) => { await sendJson(url, "PATCH", v); onSaved(); }}/>}
    {open === "cartons" && <Dialog title={`Cartons for ${s.shipment_number}`} onClose={() => setOpen(null)} wide><div className="space-y-4"><ul className="carton-rows">{rows.map((r) => <li key={r.key}><label className="field">Cartons<input type="number" min={1} value={r.cartons} onChange={(e) => change(r.key, { cartons: e.target.value })}/></label><label className="field">Pieces in each<input type="number" min={1} value={r.perCarton} onChange={(e) => change(r.key, { perCarton: e.target.value })}/></label><label className="field">Weight each (kg)<input type="number" min={0} step="any" value={r.grossKg} onChange={(e) => change(r.key, { grossKg: e.target.value })}/></label><label className="field">Size (cm)<input maxLength={60} value={r.size} placeholder="60 × 40 × 50" onChange={(e) => change(r.key, { size: e.target.value })}/></label>{rows.length > 1 && <button type="button" className="icon-btn" aria-label="Remove this row" onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}><Trash2 size={16}/></button>}</li>)}</ul>
      <button type="button" className="btn" onClick={() => setRows((all) => [...all, { key: Math.max(0, ...all.map((r) => r.key)) + 1, cartons: "1", perCarton: "", grossKg: "", size: "" }])}><Plus size={16}/>Different carton</button><p className={packed === s.quantity_shipped ? "alert is-ok" : "alert is-warn"}>{packed} of {s.quantity_shipped} pieces packed</p>{error && <p role="alert" className="alert is-error">{error}</p>}
      <div className="actions"><button type="button" className="btn is-primary" disabled={busy || packed !== s.quantity_shipped} onClick={() => void save()}>{busy ? "Saving…" : "Save cartons"}</button><button type="button" className="btn" onClick={() => setOpen(null)}>Cancel</button></div></div></Dialog>}</div>;
}
