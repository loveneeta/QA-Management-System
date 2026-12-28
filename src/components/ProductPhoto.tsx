"use client";

import { useEffect, useState } from "react";
import { Package } from "lucide-react";

const CHANGED = "product-photo-changed";
/** Tell every picture of this product on the page to load again. */
export const productPhotoChanged = (productId: string) => window.dispatchEvent(new CustomEvent(CHANGED, { detail: productId }));

/** The product's photo, or its drawing when there is no photo yet. */
export function ProductPhoto({ productId, name, size = "sm", decorative }: { productId: string | null | undefined; name: string; size?: "xs" | "sm" | "md" | "lg"; decorative?: boolean }) {
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => { setFailed(false); }, [productId]);
  useEffect(() => {
    const changed = (e: Event) => { if ((e as CustomEvent).detail === productId) { setFailed(false); setVersion((v) => v + 1); } };
    window.addEventListener(CHANGED, changed);
    return () => window.removeEventListener(CHANGED, changed);
  }, [productId]);
  return <span className={`product-photo is-${size}`}>{productId && !failed
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={`/api/products/${productId}/photo?size=${size === "lg" ? "full" : "thumb"}${version ? `&v=${version}` : ""}`} alt={decorative ? "" : name} loading="lazy" decoding="async" onError={() => setFailed(true)}/>
    : <Package aria-label={decorative ? undefined : `No picture of ${name}`} aria-hidden={decorative || undefined} size={size === "xs" ? 14 : size === "sm" ? 20 : 34}/>}</span>;
}
