/** Reads ?q=, ?limit= and ?offset= the same way for every long list. */
export function readPage(params: URLSearchParams, fallback = 50, most = 100) {
  const whole = (name: string, other: number) => { const n = Number(params.get(name) ?? other); return Number.isInteger(n) && n >= 0 ? n : other; };
  const q = (params.get("q") || "").trim().slice(0, 100);
  return { q, like: `%${q.replace(/[\\%_]/g, "\\$&")}%`, limit: Math.min(most, Math.max(1, whole("limit", fallback))), offset: Math.min(whole("offset", 0), 10_000_000) };
}
/** Lists without pages show the newest records only. Older ones are found by searching. */
export const LIST_LIMIT = 300;
export const newest = <T,>(rows: T[]) => ({ rows: rows.slice(0, LIST_LIMIT), hasMore: rows.length > LIST_LIMIT });
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const uuidOrNull = (value: string | null) => (value && UUID.test(value) ? value : null);
