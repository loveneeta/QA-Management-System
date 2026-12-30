import type { SearchOption } from "@/components/SearchSelect";

async function read<T>(url: string): Promise<T> { const r = await fetch(url, { cache: "no-store" }); if (!r.ok) throw new Error("Search failed."); return r.json(); }

/** Products matching what was typed, newest first. */
export async function findProducts(query: string, category?: string): Promise<SearchOption[]> {
  const { products } = await read<{ products: { id: string; sku: string; name: string }[] }>(`/api/products?${new URLSearchParams({ q: query, limit: "30", status: "active", ...(category ? { category } : {}) })}`);
  return products.map((p) => ({ value: p.id, label: `${p.sku} · ${p.name}` }));
}

export type OrderLine = { id: string; order_id: string; order_number: string; sku: string; product_name: string; ordered_quantity: number; batch_number: string | null; process: { blocked: { final: string | null } } };
export const lineLabel = (l: OrderLine) => [l.order_number, l.sku, l.product_name, l.batch_number, `${l.ordered_quantity.toLocaleString("en-IN")} pieces`].filter(Boolean).join(" · ");
/** Order lines that still have pieces to make or dispatch, with why Final QC is held. */
export async function findLines(query: string): Promise<OrderLine[]> { return (await read<{ lines: OrderLine[] }>(`/api/qc/lines?${new URLSearchParams({ q: query })}`)).lines; }
