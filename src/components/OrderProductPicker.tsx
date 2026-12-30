"use client";

import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { ProductPhoto } from "@/components/ProductPhoto";

export type OrderProduct = { order: string; sku: string; product?: string; productId?: string };

/** One search box for "which product, on which order". Choosing shows it as a card with its picture. */
export function OrderProductPicker({ value, onChange, required = false }: { value: OrderProduct | null; onChange: (item: OrderProduct | null) => void; required?: boolean }) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<OrderProduct[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (!open || value) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setStatus("Searching…");
      try {
        const response = await fetch(`/api/quality/lookup?${new URLSearchParams({ q: query })}`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Search failed.");
        const found = data.options.map((r: { order_number: string; sku: string; product_name: string; product_id: string }) => ({ order: r.order_number, sku: r.sku, product: r.product_name, productId: r.product_id }));
        setOptions(found); setActive(0); setStatus(!found.length ? "Nothing matches. Check the order number or product name." : found.length === 50 ? "Showing the first 50. Type more to narrow it down." : "");
      } catch (e) { if (!controller.signal.aborted) setStatus(e instanceof Error ? e.message : "Search failed."); }
    }, query ? 200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, open, value]);
  const choose = (item?: OrderProduct) => { if (item) { onChange(item); setOpen(false); setQuery(""); } };
  function keys(e: KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setOpen(true); setActive((a) => Math.max(0, Math.min(options.length - 1, a + (e.key === "ArrowDown" ? 1 : -1)))); }
    else if (e.key === "Enter" && open) { e.preventDefault(); if (status !== "Searching…") choose(options[active]); }
    else if (e.key === "Escape" && open) { e.stopPropagation(); e.preventDefault(); setOpen(false); }
  }
  const hidden = <><input type="hidden" name="order" value={value?.order || ""}/><input type="hidden" name="sku" value={value?.sku || ""}/></>;
  if (value) return <div className="picked-product">{hidden}<ProductPhoto productId={value.productId} name={value.product || value.sku} size="sm"/><span><strong>{value.product || value.sku}</strong><small>{value.order} · {value.sku}</small></span>
    <button type="button" className="btn" onClick={() => { onChange(null); setOpen(true); }}>Change</button></div>;
  return <div className="search-select" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>{hidden}
    <label className="field" htmlFor={id}>Order number or product{required ? "" : " (optional)"}
      <input id={id} type="search" role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-activedescendant={open && options[active] ? `${id}-${active}` : undefined} autoComplete="off" required={required} placeholder="Start typing to search" value={query}
        onFocus={() => setOpen(true)} onChange={(e) => { setQuery(e.target.value); setStatus("Searching…"); setOpen(true); }} onKeyDown={keys}/></label>
    {open && <ul id={`${id}-list`} role="listbox" aria-label="Products on orders" className="product-options">{options.map((o, i) => <li key={`${o.order}|${o.sku}`} id={`${id}-${i}`} role="option" aria-selected={i === active} onPointerMove={() => setActive(i)} onPointerDown={(e) => { e.preventDefault(); choose(o); }}>
      <ProductPhoto productId={o.productId} name="" decorative size="xs"/><span><strong>{o.product || o.sku}</strong><small>{o.order} · {o.sku}</small></span></li>)}</ul>}
    <p className="hint" role="status">{open ? status : query ? "Pick the product from the list." : ""}</p></div>;
}
