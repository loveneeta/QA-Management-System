"use client";
import { useEffect, useRef } from "react";

const EVENT = "open-new";
/** Lets the "New" menu open a form: through ?modal= from another page, or at once when its page is already open. */
export function useOpenNew(name: string, open: () => void) {
  const latest = useRef(open);
  useEffect(() => { latest.current = open; });
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("modal") === name) {
      latest.current();
      // Otherwise a refresh would open the form again.
      url.searchParams.delete("modal"); window.history.replaceState(window.history.state, "", url);
    }
    const listen = (e: Event) => { if ((e as CustomEvent).detail === name) latest.current(); };
    window.addEventListener(EVENT, listen);
    return () => window.removeEventListener(EVENT, listen);
  }, [name]);
}
export const openNew = (name: string) => window.dispatchEvent(new CustomEvent(EVENT, { detail: name }));

export type RecordType = "product" | "order" | "inspection";
const RECORD = "open-record";
/** Open the pop-up card for any record, from anywhere. */
export const openRecord = (type: RecordType, id: string) => window.dispatchEvent(new CustomEvent(RECORD, { detail: { type, id } }));
export function useRecordRequests(handler: (request: { type: RecordType; id: string }) => void) {
  const latest = useRef(handler);
  useEffect(() => { latest.current = handler; });
  useEffect(() => {
    const listen = (e: Event) => latest.current((e as CustomEvent).detail);
    window.addEventListener(RECORD, listen);
    return () => window.removeEventListener(RECORD, listen);
  }, []);
}
