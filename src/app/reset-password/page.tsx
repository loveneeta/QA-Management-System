"use client";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";

/** Asks for a reset link, or sets the new password when opened from one. The token is after "#", which is never sent to a server log. */
export default function ResetPassword() {
  const [token, setToken] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), [done, setDone] = useState("");
  useEffect(() => { const t = window.location.hash.slice(1); if (/^[0-9a-f]{64}$/.test(t)) setToken(t); }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget); setError("");
    if (token && f.get("next") !== f.get("again")) { setError("The two passwords are not the same."); return; }
    setBusy(true);
    try {
      const r = await fetch("/api/auth/reset-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(token ? { token, newPassword: f.get("next") } : { email: f.get("email") }) }), d = await r.json();
      if (!r.ok) throw new Error(d.error || "This did not work. Try again.");
      if (token) window.history.replaceState(null, "", "/reset-password");
      setDone(token ? "Your password is changed. Sign in with the new one." : d.emailReady ? "If that email has an account, a link is on its way. It works for one hour." : "This server cannot send email yet. Ask your company administrator for a reset link.");
    } catch (x) { setError(x instanceof Error ? x.message : "This did not work. Try again."); } finally { setBusy(false); }
  }
  return <main className="login-page"><div className="login-panel is-single"><section className="login-form"><h2>{token ? "Choose a new password" : "Reset your password"}</h2>
    <p>{token ? "Use at least 10 characters. A few words together work well." : "Enter your work email and we will send you a link."}</p>
    {error && <div role="alert" className="login-error">{error}</div>}
    {done ? <p role="status">{done}</p> : <form className="space-y-4" onSubmit={(e) => void submit(e)}>{token
      ? <><label>New password<span className="login-input"><input name="next" type="password" autoComplete="new-password" required minLength={10} maxLength={200}/></span></label><label>New password again<span className="login-input"><input name="again" type="password" autoComplete="new-password" required minLength={10} maxLength={200}/></span></label></>
      : <label>Work email<span className="login-input"><input name="email" type="email" autoComplete="username" required/></span></label>}
      <button className="login-submit" disabled={busy}>{token ? "Save password" : "Send link"}</button></form>}
    <Link className="login-back" href="/login">Back to sign in</Link></section></div></main>;
}
