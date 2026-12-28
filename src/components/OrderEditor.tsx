"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Dialog } from "@/components/Dialog";
import { ProductPhoto } from "@/components/ProductPhoto";
import { orderLabel } from "@/lib/orders/status-labels";

type Order = { id: string; order_number: string; status: string; priority: string; notes: string | null; due: string; sales_order_number: string | null; production_start_date: string | null; customer_id: string | null; customer_name: string | null;
  items: { id: string; productId: string; productName: string; sku: string; orderedQuantity: number; clearedQuantity: number; dispatchedQuantity: number; batchNumber: string | null }[] };
type End = "on_hold" | "cancelled" | "completed";
const ENDINGS: Record<End, { title: string; text: string; button: string }> = {
  on_hold: { title: "Put on hold", text: "No inspection, production step or shipment can be recorded until you resume it.", button: "Put on hold" },
  cancelled: { title: "Cancel this order", text: "All work on it stops. This cannot be undone.", button: "Cancel the order" },
  completed: { title: "Close short", text: "The remaining pieces will not be made or shipped. This cannot be undone.", button: "Close the order" },
};

export function OrderEditor({ id, customers, canManage, canEnd, onClose, onSaved }: { id: string; customers: { id: string; name: string; code: string }[]; canManage: boolean; canEnd: boolean; onClose: () => void; onSaved: (message: string) => void }) {
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ending, setEnding] = useState<End | null>(null);
  const load = useCallback(async () => {
    try { const r = await fetch(`/api/orders/${id}`, { cache: "no-store" }), d = await r.json(); if (!r.ok) throw new Error(d.error || "This order could not be opened."); setOrder(d.order); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  async function send(body: object, done: string) {
    setBusy(true); setError("");
    try { const r = await fetch(`/api/orders/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), d = await r.json(); if (!r.ok) throw new Error(d.error || "The order was not saved."); onSaved(done); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  if (!order) return <Dialog title="Order" onClose={onClose}>{error ? <p role="alert" className="alert is-error">{error}</p> : <p role="status">Opening order…</p>}</Dialog>;
  const ended = ["completed", "cancelled"].includes(order.status), shipped = order.items.some((i) => i.dispatchedQuantity > 0), editable = canManage && !ended;
  const save = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const fd = new FormData(e.currentTarget);
    const items = order.items.map((i) => ({ id: i.id, orderedQuantity: Number(fd.get(`qty-${i.id}`)) })).filter((x, n) => x.orderedQuantity !== order.items[n].orderedQuantity);
    void send({ salesOrderNumber: String(fd.get("sales") || "").trim() || null, productionStartDate: fd.get("start") || null, priority: fd.get("priority"), customerId: fd.get("customer") || null, notes: String(fd.get("notes") || ""), ...(fd.get("due") !== order.due ? { targetDispatchDate: fd.get("due") } : {}), ...(items.length ? { items } : {}) }, `${order.order_number} saved.`); };
  return <Dialog title={`Order ${order.order_number}`} onClose={onClose} wide>
    <div className="space-y-5"><p><span className={`pill is-${order.status === "completed" ? "ok" : order.status === "cancelled" ? "bad" : order.status === "on_hold" ? "warn" : "info"}`}>{orderLabel(order.status)}</span></p>
      {error && <p role="alert" className="alert is-error">{error}</p>}
      {ending ? <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void send({ status: ending, reason: new FormData(e.currentTarget).get("reason") }, `${order.order_number}: ${ENDINGS[ending].title.toLowerCase()}.`); }}>
        <h3 className="panel-title">{ENDINGS[ending].title}</h3><p>{ENDINGS[ending].text}</p><label className="field">Reason<textarea name="reason" rows={2} required minLength={5} maxLength={1000}/></label>
        <div className="actions"><button className={ending === "on_hold" ? "btn is-primary" : "btn is-danger"} disabled={busy}>{busy ? "Saving…" : ENDINGS[ending].button}</button><button type="button" className="btn" onClick={() => setEnding(null)}>Back</button></div></form>
      : <><form className="space-y-4" onSubmit={save}><fieldset disabled={!editable || busy} className="space-y-4">
          <div className="form-grid"><label className="field">Customer<select name="customer" defaultValue={order.customer_id || ""}><option value="">No customer</option>{order.customer_id && !customers.some((c) => c.id === order.customer_id) && <option value={order.customer_id}>{order.customer_name}</option>}{customers.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.code})</option>)}</select></label>
            <label className="field">Sales order number<input name="sales" maxLength={100} defaultValue={order.sales_order_number || ""}/></label>
            <label className="field">Production starts<input type="date" name="start" max={order.due} defaultValue={order.production_start_date || ""}/></label>
            <label className="field">Dispatch date<input type="date" name="due" required defaultValue={order.due}/></label>
            <label className="field">Priority<select name="priority" defaultValue={order.priority}><option value="standard">Standard</option><option value="rush">Rush</option><option value="urgent">Urgent</option></select></label></div>
          <div><p className="field">Products</p><ul className="order-lines">{order.items.map((i) => <li key={i.id}><ProductPhoto productId={i.productId} name="" decorative size="sm"/><span><strong>{i.productName}</strong><small>{[i.sku, i.batchNumber].filter(Boolean).join(" · ")}</small><small>{i.clearedQuantity.toLocaleString("en-IN")} cleared, {i.dispatchedQuantity.toLocaleString("en-IN")} dispatched</small></span>
            <label className="field">Pieces<input type="number" name={`qty-${i.id}`} min={Math.max(1, i.clearedQuantity)} required defaultValue={i.orderedQuantity}/></label></li>)}</ul></div>
          <label className="field">Notes<textarea name="notes" rows={3} maxLength={4000} defaultValue={order.notes || ""}/></label></fieldset>
          {editable && <div className="actions"><button className="btn is-primary" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
            {order.status === "on_hold" ? <button type="button" className="btn" disabled={busy} onClick={() => void send({ status: "active" }, `${order.order_number} resumed.`)}>Resume order</button> : <button type="button" className="btn" onClick={() => setEnding("on_hold")}>Put on hold</button>}
            {canEnd && <button type="button" className="btn" onClick={() => setEnding(shipped ? "completed" : "cancelled")}>{shipped ? "Close short" : "Cancel order"}</button>}</div>}</form></>}</div>
  </Dialog>;
}
