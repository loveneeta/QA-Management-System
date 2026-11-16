"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, Lock, Mail, Key, AlertCircle, ArrowRight, CheckCircle2 } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("senior.qa@noblecrafts.com");
  const [password, setPassword] = useState("SeniorQA2026!");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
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
        body: JSON.stringify({ email, password, mfaCode: mfaCode || undefined }),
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
    setError(null);
  };

  return (
    <div className="min-h-screen bg-qa-bg flex flex-col justify-center items-center p-4">
      {/* Container */}
      <div className="w-full max-w-md">
        {/* Brand Header */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-xl bg-qa-navy text-white shadow-md mb-3">
            <ShieldCheck className="w-8 h-8 text-qa-accent" />
          </div>
          <h1 className="text-2xl font-bold text-qa-navy tracking-tight">QA Management System</h1>
          <p className="text-sm text-qa-muted mt-1">Manufacturing Quality Assurance Platform</p>
        </div>

        {/* Form Card */}
        <div className="bg-qa-surface border border-qa-border rounded-xl shadow-sm p-6 sm:p-8">
          <div className="mb-6 pb-4 border-b border-qa-border">
            <h2 className="text-lg font-semibold text-qa-navy">Sign In</h2>
            <p className="text-xs text-qa-muted mt-0.5">Enter your credentials to access your workspace</p>
          </div>

          {error && (
            <div className="mb-5 p-3 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2.5 text-qa-danger text-sm">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-qa-text uppercase tracking-wider mb-1.5">
                Work Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-qa-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-qa-border rounded-lg focus:outline-none focus:ring-2 focus:ring-qa-accent focus:border-transparent text-qa-text"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-qa-text uppercase tracking-wider mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-qa-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-qa-border rounded-lg focus:outline-none focus:ring-2 focus:ring-qa-accent focus:border-transparent text-qa-text"
                />
              </div>
            </div>

            {mfaRequired && (
              <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg">
                <label className="block text-xs font-semibold text-qa-navy uppercase tracking-wider mb-1.5">
                  Two-Factor Authentication Code
                </label>
                <div className="relative">
                  <Key className="w-4 h-4 text-qa-accent absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder="6-digit code"
                    maxLength={6}
                    className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-qa-border rounded-lg focus:outline-none focus:ring-2 focus:ring-qa-accent focus:border-transparent text-qa-text"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 bg-qa-navy hover:bg-qa-blue text-white font-medium rounded-lg shadow-sm transition-colors flex items-center justify-center gap-2 mt-2 cursor-pointer disabled:opacity-50"
            >
              {loading ? "Authenticating..." : "Sign In"}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {/* Quick Demo Switcher */}
          <div className="mt-6 pt-5 border-t border-qa-border">
            <p className="text-xs font-semibold text-qa-muted uppercase tracking-wider mb-2.5">
              Instant 1-Click Test Accounts:
            </p>
            {/* Senior Management Tester Highlight Card */}
            <button
              type="button"
              onClick={() => fillQuickAccount("senior.qa@noblecrafts.com", "SeniorQA2026!")}
              className="w-full mb-2 p-2.5 border-2 border-emerald-500 rounded-lg bg-emerald-50/70 hover:bg-emerald-100 text-left transition flex items-center justify-between"
            >
              <div>
                <div className="font-bold text-emerald-950 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  Senior QA Director (Safe Live UAT Mode)
                </div>
                <div className="text-xs text-emerald-800 font-medium">
                  Noble Art & Craft — UAT Simulation Lab • Zero Commercial Contamination
                </div>
              </div>
              <span className="text-[10px] font-bold bg-emerald-600 text-white px-2 py-0.5 rounded shadow-sm">
                SAFE UAT
              </span>
            </button>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <button
                type="button"
                onClick={() => fillQuickAccount("admin@noblecrafts.com", "Password123!")}
                className="p-2 border border-qa-border rounded bg-qa-bg hover:bg-slate-100 text-left transition"
              >
                <div className="font-semibold text-qa-navy">Noble Crafts Admin</div>
                <div className="text-qa-muted">Tenant A • Company Admin</div>
              </button>

              <button
                type="button"
                onClick={() => fillQuickAccount("inspector@noblecrafts.com", "Password123!")}
                className="p-2 border border-qa-border rounded bg-qa-bg hover:bg-slate-100 text-left transition"
              >
                <div className="font-semibold text-qa-navy">Noble Inspector</div>
                <div className="text-qa-muted">Tenant A • QA Inspector</div>
              </button>

              <button
                type="button"
                onClick={() => fillQuickAccount("manager@heritagewood.com", "Password123!")}
                className="p-2 border border-qa-border rounded bg-qa-bg hover:bg-slate-100 text-left transition"
              >
                <div className="font-semibold text-qa-navy">Heritage Manager</div>
                <div className="text-qa-muted">Tenant B • QA Manager</div>
              </button>

              <button
                type="button"
                onClick={() => fillQuickAccount("superadmin@platform.internal", "SuperAdmin2026!")}
                className="p-2 border border-qa-border rounded bg-qa-bg hover:bg-slate-100 text-left transition"
              >
                <div className="font-semibold text-qa-navy">Platform Super Admin</div>
                <div className="text-qa-muted">All Tenants • Provisioning</div>
              </button>
            </div>
          </div>
        </div>

        {/* Security Baseline Footer */}
        <div className="text-center mt-6 text-xs text-qa-muted space-y-1">
          <div className="flex items-center justify-center gap-1.5 text-qa-success font-medium">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Enterprise Quality Assurance Platform</span>
          </div>
          <p>Protected by Enterprise Isolation Controls</p>
        </div>
      </div>
    </div>
  );
}
