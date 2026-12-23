"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, Lock, Mail, Key, AlertCircle, ArrowRight } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, ...(useRecovery
          ? { recoveryCode: mfaCode || undefined } : { mfaCode: mfaCode || undefined }) }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Authentication failed.");
        setLoading(false);
        return;
      }

      if (data.mfaRequired) {
        setMfaRequired(true);
        setLoading(false);
        return;
      }

      // Success
      router.push("/");
      router.refresh();
    } catch {
      setError("Network error connecting to authentication server.");
      setLoading(false);
    }
  };

  const fillQuickAccount = (demoEmail: string, demoPw: string) => {
    setEmail(demoEmail);
    setPassword(demoPw);
    setMfaRequired(false);
    setUseRecovery(false);
    setMfaCode("");
    setError(null);
  };

  return (
    <main className="login-page">
      <div className="login-panel">
        <section className="login-story">
          <div className="brand-link"><span className="brand-mark"><ShieldCheck size={23}/></span>
            <span><strong>Quality Workspace</strong><small>Operations platform</small></span></div>
          <div><p className="login-kicker">QUALITY OPERATIONS</p>
            <h1>One workspace for your quality team.</h1>
            <p>Manage inspections, production records and quality cases in one place.</p></div>
        </section>
        <section className="login-form">
          <h2>Sign in</h2><p>Use your work account to open your workspace.</p>
          {error && <div role="alert" className="login-error"><AlertCircle size={17}/>{error}</div>}
          <form onSubmit={handleSubmit} className="space-y-4">
            <label>Work email<span className="login-input"><Mail size={18}/><input type="email" autoComplete="username"
              required value={email} onChange={e => setEmail(e.target.value)} placeholder="name@company.com"/></span></label>
            <label>Password<span className="login-input"><Lock size={18}/><input type="password" autoComplete="current-password"
              required value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter your password"/></span></label>
            {mfaRequired && <div className="space-y-2"><label>{useRecovery?"Recovery code":"Authentication code"}<span className="login-input"><Key size={18}/><input type="text"
              inputMode={useRecovery?"text":"numeric"} autoComplete="one-time-code" required maxLength={useRecovery?32:6} value={mfaCode}
              onChange={e => setMfaCode(e.target.value)} placeholder={useRecovery?"Single-use recovery code":"6-digit code"}/></span></label>
              <button type="button" className="text-sm text-blue-700 underline" onClick={()=>{setUseRecovery(!useRecovery);setMfaCode("");}}>
                {useRecovery?"Use authenticator instead":"Use a recovery code"}</button></div>}
            <button type="submit" disabled={loading} className="login-submit">{loading ? "Signing in…" : "Sign in"} <ArrowRight size={17}/></button>
          </form>
          {process.env.NODE_ENV==="development"&&<details className="demo-accounts"><summary>Demo accounts</summary>
            <div>{[
              ["Senior QA", "senior.qa@noblecrafts.com", "SeniorQA2026!"],
              ["Company admin", "admin@noblecrafts.com", "Password123!"],
              ["Inspector", "inspector@noblecrafts.com", "Password123!"],
              ["QA manager", "manager@heritagewood.com", "Password123!"],
              ["Platform admin", "superadmin@platform.internal", "SuperAdmin2026!"],
            ].map(([label, address, secret]) => <button type="button" key={address}
              onClick={() => fillQuickAccount(address, secret)}>{label}</button>)}</div>
          </details>}
        </section>
      </div>
    </main>
  );
}
