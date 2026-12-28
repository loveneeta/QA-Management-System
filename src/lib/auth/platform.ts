import type { NextRequest } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";

/** Only the platform administrator manages companies. A company's own admin never sees the others. */
export async function platformAdmin(req: NextRequest) { const s = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || ""); return s?.user.isSuperAdmin ? s.user : null; }
