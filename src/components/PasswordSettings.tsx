"use client";
import { useState, type FormEvent } from "react";

/** Change your own password, and sign out of other devices. */
export function PasswordSettings() {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  async function send(method: "POST" | "DELETE", data?: unknown) {
    setBusy(true); setError(""); setNotice("");
    try {
      const r = await fetch("/api/auth/password", { method, headers: { "Content-Type": "application/json" }, body: data ? JSON.stringify(data) : undefined }), d = await r.json();
      if (!r.ok) throw new Error(d.error || "This did not work. Try again.");
      return d as { signedOut: number };
    } catch (e) { setError(e instanceof Error ? e.message : "This did not work. Try again."); return null; } finally { setBusy(false); }
  }
  const places = (n: number) => (n ? ` ${n} other sign-in${n === 1 ? " was" : "s were"} ended.` : "");
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const form = e.currentTarget, f = new FormData(form);
    if (f.get("next") !== f.get("again")) { setNotice(""); setError("The two new passwords are not the same."); return; }
    const done = await send("POST", { current: f.get("current"), next: f.get("next") });
    if (done) { form.reset(); setNotice(`Password changed.${places(done.signedOut)}`); }
  }
  return <section className="panel space-y-4"><div><h2 className="panel-title">Password</h2><p className="hint">Your password also signs your decisions, so nobody else should know it, not even your administrator.</p></div>
    {error && <p role="alert" className="alert is-error">{error}</p>}{notice && <p role="status" className="alert is-ok">{notice}</p>}
    <form className="space-y-4" onSubmit={(e) => void save(e)}>
      <label className="field">Current password<input name="current" type="password" autoComplete="current-password" required maxLength={200}/></label>
      <div className="form-grid"><label className="field">New password<input name="next" type="password" autoComplete="new-password" required minLength={10} maxLength={200}/></label>
        <label className="field">New password again<input name="again" type="password" autoComplete="new-password" required minLength={10} maxLength={200}/></label></div>
      <div className="actions"><button className="btn is-primary" disabled={busy}>Change password</button>
        <button type="button" className="btn" disabled={busy} onClick={() => void send("DELETE").then((d) => d && setNotice(d.signedOut ? `Done.${places(d.signedOut)}` : "You are not signed in anywhere else."))}>Sign out other devices</button></div></form></section>;
}
