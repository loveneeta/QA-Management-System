"use client";
import { useEffect, useState } from "react";

/** The value once typing has paused, so a search is not sent for every letter. */
export function useSettled(value: string, wait = 300): string {
  const [settled, setSettled] = useState(value.trim());
  useEffect(() => { const t = setTimeout(() => setSettled(value.trim()), wait); return () => clearTimeout(t); }, [value, wait]);
  return settled;
}
