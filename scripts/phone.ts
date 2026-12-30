import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import QRCode from "qrcode";

/**
 * npm run phone. Opens the running app (npm run dev) to phones on the same Wi-Fi, for a demo.
 * Phones allow the camera only on a secure address, so this adds one in front of the app with a certificate made on this computer.
 * Nothing goes to the internet. Stop it with Ctrl+C.
 */
const APP_PORT = Number(process.env.PORT || 3000), PHONE_PORT = 3443;
const address = Object.entries(os.networkInterfaces()).sort(([a], [b]) => Number(b === "en0") - Number(a === "en0"))
  .flatMap(([, list]) => list || []).find((n) => n.family === "IPv4" && !n.internal && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address))?.address;
if (!address) { console.error("This computer is not on a Wi-Fi or office network."); process.exit(1); }

const folder = path.join(process.cwd(), "storage", ".phone"), key = path.join(folder, `${address}.key`), cert = path.join(folder, `${address}.crt`);
if (!fs.existsSync(cert)) {
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "90", "-keyout", key, "-out", cert, "-subj", "/CN=Noble QA demo", "-addext", `subjectAltName=IP:${address}`], { stdio: "ignore" });
  fs.chmodSync(key, 0o600);
}

const forward = (req: http.IncomingMessage) => ({ host: "localhost", port: APP_PORT, method: req.method, path: req.url, headers: { ...req.headers, "x-forwarded-proto": "https", "x-forwarded-for": req.socket.remoteAddress || "" } });
const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
  const up = http.request(forward(req), (r) => { res.writeHead(r.statusCode || 502, r.headers); r.pipe(res); });
  up.on("error", () => { if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" }); res.end("The app is not running on the computer. Start it with npm run dev."); });
  req.pipe(up);
});
// The development server's live connection.
server.on("upgrade", (req, socket, head) => {
  const up = http.request(forward(req));
  up.on("upgrade", (r, other, rest) => {
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(r.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
    if (rest.length) socket.write(rest); if (head.length) other.write(head);
    other.pipe(socket).pipe(other); other.on("error", () => socket.destroy()); socket.on("error", () => other.destroy());
  });
  up.on("response", () => socket.destroy()); up.on("error", () => socket.destroy()); up.end();
});
server.on("error", (e: NodeJS.ErrnoException) => { console.error(e.code === "EADDRINUSE" ? "The phone address is already open in another window." : e.message); process.exit(1); });
server.listen(PHONE_PORT, "0.0.0.0", async () => {
  const url = `https://${address}:${PHONE_PORT}`;
  if (process.argv[2]) await QRCode.toFile(process.argv[2], url, { width: 520, margin: 2 });
  console.log(`${await QRCode.toString(url, { type: "terminal", small: true })}\nOpen this on a phone on the same Wi-Fi: ${url}`);
});
