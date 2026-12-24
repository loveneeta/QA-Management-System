"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { WorkspaceFrame } from "@/components/WorkspaceFrame";

interface MfaStatus {
  mfaEnabled: boolean;
  mfaEnabledAt: string | null;
  setupPending: boolean;
  remainingRecoveryCodes: number;
}

export default function SecuritySettingsPage() {
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [setupData, setSetupData] = useState<{ qrCodeDataUrl: string; manualKey: string } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function loadStatus() {
    setError("");
    const res = await fetch("/api/auth/mfa");
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || "Unable to load MFA status");
      return;
    }
    setStatus(json);
  }

  useEffect(() => {
    void loadStatus();
  }, []);

  async function startSetup() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setup" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Setup failed");
      setSetupData({ qrCodeDataUrl: json.qrCodeDataUrl, manualKey: json.manualKey });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to initialize MFA");
    } finally {
      setBusy(false);
    }
  }

  async function verifyEnrollment(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify", code }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Verification failed");
      setSetupData(null);
      setCode("");
      setRecoveryCodes(json.recoveryCodes || []);
      setMessage("MFA enabled successfully. Save your single-use recovery codes below.");
      await loadStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Verification failed");
    } finally {
      setBusy(false);
    }
  }

  async function disableMfa(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disable", password, code }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to disable MFA");
      setPassword("");
      setCode("");
      setRecoveryCodes(null);
      setMessage("MFA disabled. All sessions were revoked — please sign in again.");
      await loadStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Disable failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <WorkspaceFrame><main className="max-w-2xl mx-auto p-6 space-y-6">
      <div className="flex items-center justify-between">
        <Link href="/" className="text-sm text-blue-600 hover:underline">
          ← Back to Dashboard
        </Link>
      </div>
      <h1 className="text-2xl font-bold text-slate-900">Account Security &amp; Multi-Factor Authentication</h1>

      {error && (
        <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      )}
      {message && (
        <div role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800">
          {message}
        </div>
      )}

      {!status ? (
        <div className="animate-pulse h-24 rounded-lg bg-slate-200" />
      ) : (
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-semibold text-slate-900">Two-Factor Authentication (TOTP)</h2>
              <p className="text-sm text-slate-600">
                Status: {status.mfaEnabled ? "Enabled" : "Not Enabled"}
                {status.mfaEnabled ? ` (${status.remainingRecoveryCodes} unused recovery codes)` : ""}
              </p>
            </div>
            {!status.mfaEnabled && !setupData && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void startSetup()}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                Enable MFA
              </button>
            )}
          </div>

          {setupData && (
            <div className="space-y-4 border-t pt-4">
              <p className="text-sm text-slate-700">
                Scan this QR code with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password), then enter the 6-digit code to activate MFA.
              </p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={setupData.qrCodeDataUrl} alt="MFA Setup QR Code" className="w-48 h-48 border rounded-lg p-2 bg-white" />
              <p className="text-xs font-mono text-slate-600 break-all">Manual key: {setupData.manualKey}</p>
              <form onSubmit={verifyEnrollment} className="flex gap-2">
                <input
                  type="text"
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="6-digit verification code"
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  Verify &amp; Activate
                </button>
              </form>
            </div>
          )}

          {recoveryCodes && recoveryCodes.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 space-y-2">
              <h3 className="font-semibold text-amber-900 text-sm">Single-Use Recovery Codes (shown once)</h3>
              <div className="grid grid-cols-2 gap-2 font-mono text-xs text-slate-900">
                {recoveryCodes.map((c) => (
                  <span key={c} className="rounded bg-white border border-amber-200 px-2 py-1">
                    {c}
                  </span>
                ))}
              </div>
            </div>
          )}

          {status.mfaEnabled && (
            <form onSubmit={disableMfa} className="space-y-3 border-t pt-4">
              <h3 className="font-semibold text-slate-900 text-sm">Disable MFA</h3>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Current password"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="text"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Current 6-digit TOTP code"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg border border-red-600 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                Disable MFA &amp; Revoke Sessions
              </button>
            </form>
          )}
        </section>
      )}
    </main></WorkspaceFrame>
  );
}
