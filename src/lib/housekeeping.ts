import { adminPool } from "@/db";

/** Removes sign-ins, reset links and limit counters that expired over a week ago. They can no longer be used for anything. */
export async function clearExpired() {
  const gone = async (table: string) => (await adminPool.query(`DELETE FROM ${table} WHERE expires_at < now() - interval '7 days'`)).rowCount || 0;
  return { sessions: await gone("sessions"), resetLinks: await gone("password_reset_tokens"), limits: await gone("rate_limit_entries") };
}
