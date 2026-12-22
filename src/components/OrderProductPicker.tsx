"use client";

import { useEffect, useId, useState } from "react";
import { Search } from "lucide-react";

export type OrderProduct = { order: string; sku: string; product?: string };
const key = (item: OrderProduct) => JSON.stringify([item.order, item.sku]);
export function OrderProductPicker({ value, onChange, required = false }: {
  value: OrderProduct | null; onChange: (item: OrderProduct | null) => void; required?: boolean;
}) {
  const id = useId();
  const [query,setQuery] = useState("");
  const [options,setOptions] = useState<OrderProduct[]>([]);
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState("");
  useEffect(()=>{
    const controller = new AbortController();
    const timer = setTimeout(async()=>{
      setLoading(true); setError("");
      try {
        const response = await fetch(`/api/quality/lookup?${new URLSearchParams({q:query})}`, {signal:controller.signal});
        const data = await response.json();
        if(!response.ok) throw new Error(data.error || "Search failed.");
        setOptions(data.options.map((r:{order_number:string;sku:string;product_name:string})=>({
          order:r.order_number, sku:r.sku, product:r.product_name
        })));
      } catch(e) { if(!controller.signal.aborted) setError(String(e)); }
      finally { if(!controller.signal.aborted) setLoading(false); }
    },200);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[query]);
  const visible = value && !options.some(o=>key(o)===key(value)) ? [value,...options] : options;
  return <div className="search-select">
    <label className="search-select-label" htmlFor={id}>Order and product{required?" *":""}</label>
    <div className="search-select-input"><Search size={17} aria-hidden="true"/>
      <input type="search" aria-label="Search order number, SKU or product" placeholder="Search order number, SKU or product"
        value={query} onChange={e=>setQuery(e.target.value)}/></div>
    <select id={id} required={required} value={value?key(value):""} onChange={e=>{
      onChange(visible.find(o=>key(o)===e.target.value)||null); setQuery("");
    }}>
      <option value="">Select an order and SKU</option>
      {visible.map(o=><option key={key(o)} value={key(o)}>{o.order} · {o.sku}{o.product?` · ${o.product}`:""}</option>)}
    </select>
    <input type="hidden" name="order" value={value?.order||""}/>
    <input type="hidden" name="sku" value={value?.sku||""}/>
    <small role={error?"alert":"status"}>{error || (loading?"Searching…":options.length===50?"Showing first 50. Refine your search.":`${options.length} matches`)}</small>
  </div>;
}
