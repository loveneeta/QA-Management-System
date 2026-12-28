import tls from "node:tls";
import type { Duplex } from "node:stream";

export type Mail = { to: string; subject: string; text: string };
export type SmtpConfig = { host: string; port: number; user: string; password: string; from: string };
/** SMTP over TLS (port 465), which every common mail provider offers. Returns null until all settings are present. */
export function smtpConfig(env = process.env): SmtpConfig | null {
  const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASSWORD: password } = env, from = env.SMTP_FROM || user, port = Number(env.SMTP_PORT || 465);
  return host && user && password && from && Number.isInteger(port) ? { host, port, user, password, from } : null;
}
const ADDRESS = /^[^\s<>"(),;:@\\]+@[^\s<>"(),;:@\\]+\.[^\s<>"(),;:@\\]+$/;
const encoded = (s: string) => `=?UTF-8?B?${Buffer.from(s.replace(/[\r\n]+/g, " ")).toString("base64")}?=`;

export async function sendMail(c: SmtpConfig, mail: Mail, connect: () => Duplex = () => tls.connect({ host: c.host, port: c.port, servername: c.host })): Promise<void> {
  // Addresses go straight into protocol commands, so anything unusual is refused rather than cleaned.
  if (!ADDRESS.test(mail.to) || !ADDRESS.test(c.from)) throw new Error("Invalid email address.");
  const socket = connect(); let buffer = "", wake: (() => void) | null = null, failure: Error | null = null;
  const stop = (e: Error) => { failure ??= e; wake?.(); };
  socket.on("data", (d) => { buffer += d.toString("utf8"); wake?.(); }); socket.on("error", stop); socket.on("close", () => stop(new Error("The mail server closed the connection.")));
  const timer = setTimeout(() => { stop(new Error("The mail server did not answer in time.")); socket.destroy(); }, 20_000);
  const expect = async (code: number) => { for (;;) { const last = /^(\d{3}) .*\r?\n/m.exec(buffer); if (last) { buffer = ""; if (Number(last[1]) !== code) throw new Error(`The mail server refused the message (${last[1]}).`); return; } if (failure) throw failure; await new Promise<void>((r) => { wake = r; }); wake = null; } };
  const say = async (line: string, code: number) => { socket.write(`${line}\r\n`); await expect(code); };
  try {
    await expect(220); await say("EHLO localhost", 250); await say("AUTH LOGIN", 334); await say(Buffer.from(c.user).toString("base64"), 334); await say(Buffer.from(c.password).toString("base64"), 235);
    await say(`MAIL FROM:<${c.from}>`, 250); await say(`RCPT TO:<${mail.to}>`, 250); await say("DATA", 354);
    const lines = Buffer.from(mail.text).toString("base64").match(/.{1,76}/g) || [];
    await say([`From: <${c.from}>`, `To: <${mail.to}>`, `Subject: ${encoded(mail.subject)}`, `Date: ${new Date().toUTCString()}`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", ...lines, "."].join("\r\n"), 250);
    socket.write("QUIT\r\n");
  } finally { clearTimeout(timer); socket.end(); }
}
