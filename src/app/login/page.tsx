"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import nobleLogo from "@/assets/noble-logo.png";
import {
  Lock, Mail, Key, AlertCircle, ArrowRight,
  Layers, ClipboardCheck, FileLock2, History,
} from "lucide-react";

const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 1500;

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const signIn = () => fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          ...(useRecovery
            ? { recoveryCode: mfaCode || undefined }
            : { mfaCode: mfaCode || undefined }),
        }),
      });

      let res = await signIn();
      let data = await res.json();
      // The database may be waking from idle; only that case is retried, never a rejected sign-in.
      for (let retry = 0; retry < MAX_RETRIES && res.status === 503 && data.retryable; retry++) {
        setReconnecting(true);
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        res = await signIn();
        data = await res.json();
      }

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

      router.push("/");
      router.refresh();
    } catch {
      setError("Network error connecting to authentication server.");
      setLoading(false);
    } finally {
      setReconnecting(false);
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
          <div className="brand-link">
            <Image src={nobleLogo} alt="Noble, since 1994" className="login-logo" priority/>
          </div>
          <div>
            <p className="login-kicker">Noble Art &amp; Craft House, Jodhpur</p>
            <h1>Control production quality from raw material to dispatch.</h1>
            <p>Unified workspace for orders, multi-stage QC inspections, rework, complaints, CAPA, and auditable evidence.</p>
          </div>
          <div className="login-capabilities">
            <div className="login-cap"><Layers size={14} /><span>Multi-tenant RLS isolation</span></div>
            <div className="login-cap"><ClipboardCheck size={14} /><span>Inline, Midline &amp; Final gates</span></div>
            <div className="login-cap"><FileLock2 size={14} /><span>SHA-256 evidence vault</span></div>
            <div className="login-cap"><History size={14} /><span>Immutable audit trail</span></div>
          </div>
        </section>
        <section className="login-form">
          <h2>Sign in</h2>
          <p>Enter your company credentials to continue.</p>
          {error && <div role="alert" className="login-error"><AlertCircle size={16} />{error}</div>}
          <form onSubmit={handleSubmit} className="space-y-4">
            <label>
              Work email
              <span className="login-input">
                <Mail size={16} />
                <input
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="name@company.com"
                />
              </span>
            </label>
            <label>
              Password
              <span className="login-input">
                <Lock size={16} />
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Enter your password"
                />
              </span>
            </label>
            {mfaRequired && (
              <div className="space-y-2">
                <label>
                  {useRecovery ? "Recovery code" : "Authentication code"}
                  <span className="login-input">
                    <Key size={16} />
                    <input
                      type="text"
                      inputMode={useRecovery ? "text" : "numeric"}
                      autoComplete="one-time-code"
                      required
                      maxLength={useRecovery ? 32 : 6}
                      value={mfaCode}
                      onChange={e => setMfaCode(e.target.value)}
                      placeholder={useRecovery ? "Single-use recovery code" : "6-digit code"}
                    />
                  </span>
                </label>
                <button
                  type="button"
                  className="text-xs font-semibold text-blue-700 underline"
                  onClick={() => { setUseRecovery(!useRecovery); setMfaCode(""); }}
                >
                  {useRecovery ? "Use authenticator instead" : "Use a recovery code"}
                </button>
              </div>
            )}
            <button type="submit" disabled={loading} className="login-submit">
              {reconnecting ? "Reconnecting…" : loading ? "Signing in…" : "Sign in"} <ArrowRight size={16} />
            </button>
          </form>
          <Link className="login-back" href="/reset-password">Forgot your password?</Link>
          {process.env.NODE_ENV === "development" && (
            <details className="demo-accounts">
              <summary>Demo accounts</summary>
              <div>
                {[
                  ["Senior QA", "senior.qa@noblecrafts.com", "SeniorQA2026!"],
                  ["Practice inspector", "inspector@practice.internal", "Practice2026!"],
                  ["Practice supervisor", "supervisor@practice.internal", "Practice2026!"],
                  ["Company admin", "admin@noblecrafts.com", "Password123!"],
                  ["Inspector", "inspector@noblecrafts.com", "Password123!"],
                  ["QA manager", "manager@heritagewood.com", "Password123!"],
                  ["Platform admin", "superadmin@platform.internal", "SuperAdmin2026!"],
                ].map(([label, address, secret]) => (
                  <button type="button" key={address} onClick={() => fillQuickAccount(address, secret)}>
                    {label}
                  </button>
                ))}
              </div>
            </details>
          )}
        </section>
      </div>
    </main>
  );
}
