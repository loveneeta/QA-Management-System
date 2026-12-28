import crypto from "node:crypto";
import pg from "pg";
import { hashPassword } from "../src/lib/auth/password";
import { applyCanonicalSchema } from "./canonical_schema";
import { keep, loadOnline, local, tls } from "./online_env";

/**
 * npm run online:setup            prepares a new, empty online database and its first administrator.
 * npm run online:setup -- link a@b.com   makes a new password link when the first one has expired.
 * It never touches a database that already has companies in it, and never prints a password.
 */
const stop = (message: string): never => { console.error(`\nStopped: ${message}\n`); process.exit(1); };
async function link(c: pg.Client, email: string): Promise<string> {
  const user = (await c.query("SELECT id FROM users WHERE lower(email)=lower($1) AND status='active'", [email])).rows[0]; if (!user) return stop(`${email} has no account in the online database.`);
  const token = crypto.randomBytes(32).toString("hex");
  await c.query("INSERT INTO password_reset_tokens(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')", [user.id, crypto.createHash("sha256").update(token).digest("hex")]);
  return `${new URL("/reset-password", process.env.APP_BASE_URL)}#${token}`;
}
async function main() {
  loadOnline(); const e = process.env, url = e.DATABASE_ADMIN_URL || stop("DATABASE_ADMIN_URL is empty in .env.online.local.");
  if (!/^https:\/\/[^/]+$/.test(e.APP_BASE_URL || "") || /example\.com$/.test(e.APP_BASE_URL || "")) stop("APP_BASE_URL must be your own address, such as https://qa.yourcompany.com, without a slash at the end.");
  if (!local(url) && !/sslmode=(require|verify-full)/.test(url)) stop("Add ?sslmode=require to the end of DATABASE_ADMIN_URL, so the connection is encrypted.");
  const c = new pg.Client({ connectionString: url, ssl: tls(url) }); await c.connect().catch((x) => stop(`The database did not accept the connection: ${x.message}`));
  try {
    if (process.argv[2] === "link") { console.log(`\nThis link works once, for one hour:\n${await link(c, process.argv[3] || stop("Add the email address."))}\n`); return; }
    for (const name of ["COMPANY_NAME", "COMPANY_CODE", "ADMIN_NAME", "ADMIN_EMAIL"]) if (!e[name]) stop(`${name} is empty in .env.online.local.`);
    if (!/^[A-Za-z0-9_-]{2,30}$/.test(e.COMPANY_CODE!)) stop("COMPANY_CODE may use letters, numbers, - and _ only.");
    if (e.PLATFORM_ADMIN_EMAIL && e.PLATFORM_ADMIN_EMAIL.toLowerCase() === e.ADMIN_EMAIL!.toLowerCase()) stop("PLATFORM_ADMIN_EMAIL must be different from ADMIN_EMAIL.");
    const me = (await c.query("SELECT current_user name,rolbypassrls OR rolsuper ok FROM pg_roles WHERE rolname=current_user")).rows[0];
    if (!me.ok) stop(`The database user "${me.name}" cannot manage row-level security (it needs BYPASSRLS). Use the owner user, or ask your provider.`);
    if ((await c.query("SELECT to_regclass('public.companies') IS NOT NULL x")).rows[0].x && (await c.query("SELECT count(*)::int n FROM companies")).rows[0].n) stop("This database already has companies in it, so it was left alone. To update an existing online database, run the db:migrate scripts after a backup.");

    for (const name of ["SESSION_SECRET", "SESSION_SIGNING_KEY", "CRON_SECRET"]) if (!e[name]) keep(name, crypto.randomBytes(32).toString("hex"));
    keep("APP_ENV", "production");
    console.log("1. Creating the restricted database user the app runs as");
    const password = crypto.randomBytes(24).toString("hex"), exists = (await c.query("SELECT 1 FROM pg_roles WHERE rolname='qa_app_user'")).rowCount;
    // On one shared server the same user may already serve another database, so its password is never replaced here.
    if (exists && !e.DATABASE_APP_URL) stop("The database user qa_app_user already exists. Put its connection in DATABASE_APP_URL, or use a new database project.");
    if (!exists) {
      await c.query(`CREATE ROLE qa_app_user LOGIN PASSWORD ${pg.escapeLiteral(password)} NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`);
      const app = new URL(url); app.username = "qa_app_user"; app.password = password; keep("DATABASE_APP_URL", app.toString());
    }
    console.log("2. Creating the tables and access rules");
    const log = console.log; console.log = () => {};
    try { await c.query("BEGIN"); await applyCanonicalSchema(c); await c.query("COMMIT"); } catch (x) { await c.query("ROLLBACK").catch(() => {}); throw x; } finally { console.log = log; }
    console.log("3. Adding your company and its administrator");
    // Nobody knows this first password; the link below replaces it.
    const hash = await hashPassword(crypto.randomBytes(24).toString("hex"));
    await c.query("BEGIN");
    const company = (await c.query("INSERT INTO companies(code,name,watermark_text,status) VALUES(upper($1),$2,$3,'active') RETURNING id", [e.COMPANY_CODE, e.COMPANY_NAME, e.COMPANY_NAME!.slice(0, 100)])).rows[0].id;
    const add = async (email: string, name: string, role: string) => { const id = (await c.query("INSERT INTO users(email,password_hash,full_name,status) VALUES(lower($1),$2,$3,'active') RETURNING id", [email, hash, name])).rows[0].id; await c.query("INSERT INTO tenant_memberships(tenant_id,user_id,role_id,status) VALUES($1,$2,$3,'active')", [company, id, role]); };
    await add(e.ADMIN_EMAIL!, e.ADMIN_NAME!, "COMPANY_ADMIN"); if (e.PLATFORM_ADMIN_EMAIL) await add(e.PLATFORM_ADMIN_EMAIL, `${e.ADMIN_NAME} (platform)`, "PLATFORM_SUPER_ADMIN");
    await c.query("COMMIT");
    console.log(`\nThe online database is ready.\n\nOnce the app is online, open these links to choose a password. Each works once, for one hour:\n\n${e.ADMIN_EMAIL}\n${await link(c, e.ADMIN_EMAIL!)}`);
    if (e.PLATFORM_ADMIN_EMAIL) console.log(`\n${e.PLATFORM_ADMIN_EMAIL}\n${await link(c, e.PLATFORM_ADMIN_EMAIL)}`);
    console.log(`\nLink expired? Run: npm run online:setup -- link ${e.ADMIN_EMAIL}\nNext: npm run online:check\n`);
  } finally { await c.end().catch(() => {}); }
}
main().catch((error) => { console.error("\nThe setup did not finish:", error instanceof Error ? error.message : error); process.exit(1); });
