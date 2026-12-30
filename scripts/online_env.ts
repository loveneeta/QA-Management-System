import fs from "node:fs";
import path from "node:path";

export const ONLINE_FILE = path.join(process.cwd(), ".env.online.local");
/** Reads the online settings only. The local .env.local is never used, so the two databases cannot be mixed up. */
export function loadOnline(): void {
  if (!fs.existsSync(ONLINE_FILE)) { console.error("First copy .env.online.example to .env.online.local and fill it in."); process.exit(1); }
  for (const name of fs.readFileSync(path.join(process.cwd(), ".env.online.example"), "utf8").matchAll(/^([A-Z0-9_]+)=/gm)) delete process.env[name[1]];
  process.loadEnvFile(ONLINE_FILE);
}
/** Writes a value into the online settings file, keeping everything else as it is. */
export function keep(name: string, value: string): void {
  const text = fs.readFileSync(ONLINE_FILE, "utf8"), line = `${name}=${value}`;
  fs.writeFileSync(ONLINE_FILE, new RegExp(`^${name}=.*$`, "m").test(text) ? text.replace(new RegExp(`^${name}=.*$`, "m"), () => line) : `${text.trimEnd()}\n${line}\n`, { mode: 0o600 });
  fs.chmodSync(ONLINE_FILE, 0o600); process.env[name] = value;
}
export const local = (url: string) => /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url);
export const tls = (url: string) => (local(url) ? undefined : { rejectUnauthorized: true });
