"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

/** Modal built on the browser's own dialog, which handles focus and the Escape key. */
export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { const d = ref.current; if (d && !d.open) {
      d.showModal();
      // The browser would focus the Close button first; start in the first field instead.
      d.querySelector<HTMLElement>(".dialog-body :is(input:not([type=hidden]), select, textarea)")?.focus();
    }
    return () => d?.close(); }, []);
  return <dialog ref={ref} aria-labelledby={id} className={wide ? "dialog is-wide" : "dialog"} onCancel={(e) => { e.preventDefault(); if (!document.querySelector(".evidence-overlay")) onClose(); }}>
    <header><h2 id={id}>{title}</h2><button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><X size={18}/></button></header>
    <div className="dialog-body">{children}</div>
  </dialog>;
}
