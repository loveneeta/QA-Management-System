"use client";

import { SignatureField } from "@/components/SignatureField";
import React, { useState, useEffect } from "react";
import {
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Database,
  Cpu,
  Activity,
  FileCheck,
  Download,
  Printer,
  Server,
  Zap,
  RefreshCw,
  Award,
} from "lucide-react";

interface ChecklistItem {
  id: string;
  name: string;
  status: "passed" | "warning" | "failed" | "untested";
  detail: string;
}

interface SecurityStatusResponse {
  readinessScore: number;
  status: string;
  dbLatencyMs: number | null;
  checklist: ChecklistItem[];
  rateLimiting: {
    stats: { activeBuckets: number; totalTrackedIPs: number };
    tiers: Record<string, { windowMs: number; max: number }>;
  };
  pool: { total: number; idle: number; waiting: number };
  timestamp: string;
}

interface ReleaseCertificate {
  certificateId: string;
  signerName: string;
  signerTitle: string;
  versionTag: string;
  notes: string;
  timestamp: string;
  environment: string;
  readinessCheck: string;
  checkedAt: string;
  checks: ChecklistItem[];
  digitalSignature: string;
}

export function LaunchCenterModule({
  tenantName = "Your company",
  userRole = "QA_MANAGER",
  signerDefaultName = "",
}: {
  tenantName?: string;
  userRole?: string;
  signerDefaultName?: string;
}) {
  const [loading, setLoading] = useState(true);
  const [statusData, setStatusData] = useState<SecurityStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Sign-off state
  const [signerName, setSignerName] = useState(signerDefaultName);
  const [signerTitle, setSignerTitle] = useState("");
  const [versionTag, setVersionTag] = useState("");
  const [notes, setNotes] = useState("");
  const [signing, setSigning] = useState(false);
  const [password, setPassword] = useState("");
  const [signOffError, setSignOffError] = useState<string | null>(null);
  const passedGates = statusData?.checklist.filter((item) => item.status === "passed").length ?? 0;
  const totalGates = statusData?.checklist.length ?? 0;
  const allGatesPassed = totalGates > 0 && passedGates === totalGates;
  const hasFailedGates = statusData?.checklist.some((item) => item.status === "failed" || item.status === "untested") ?? false;
  const auditProtected = statusData?.checklist.find((item) => item.id === "audit_immutability")?.status === "passed";
  const headersPresent = statusData?.checklist.find((item) => item.id === "security_headers")?.status === "passed";
  const [certificate, setCertificate] = useState<ReleaseCertificate | null>(null);
  const [showCertModal, setShowCertModal] = useState(false);

  const fetchStatus = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch("/api/system/security-status");
      if (!res.ok) {
        throw new Error(`Failed to load security status: ${res.statusText}`);
      }
      const data = await res.json();
      setStatusData(data);
    } catch (err: any) {
      setError(err.message || "Failed to load status");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
  }, []);

  const handleSignOff = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSigning(true);
      setSignOffError(null);
      const res = await fetch("/api/system/release-signoff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signerName,
          signerTitle,
          versionTag,
          notes,
          password,
        }),
      });

      if (!res.ok) {
        const errJson = await res.json();
        if (errJson.checks) fetchStatus();
        throw new Error(errJson.error || "Sign-off failed");
      }

      const resData = await res.json();
      setCertificate(resData.certificate);
      setShowCertModal(true);
      fetchStatus();
    } catch (err: any) {
      setSignOffError(err.message || "Sign-off failed.");
    } finally {
      setSigning(false);
      setPassword("");
    }
  };

  const handleDownloadManifest = () => {
    if (!statusData) return;
    const manifest = {
      project: "Quality Assurance Management System",
      tenant: tenantName,
      generatedAt: new Date().toISOString(),
      readinessScore: `${statusData.readinessScore}%`,
      status: statusData.status,
      dbLatencyMs: statusData.dbLatencyMs,
      checklist: statusData.checklist,
      rateLimiting: statusData.rateLimiting,
      poolHygiene: statusData.pool,
      signOffCertificate: certificate || "PENDING_FORMAL_SIGNATURE",
    };

    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `production-release-manifest-${versionTag.trim().toLowerCase() || "unversioned"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className=" banner">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/20 text-emerald-700 border border-emerald-500/30">
                Release checks
              </span>
              <span className="px-2 py-0.5 rounded-full text-xs font-mono bg-indigo-500/20 text-qa-navy border border-indigo-500/30">
                System Active
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-qa-navy">Launch Center</h1>
            <p className="text-qa-muted text-sm mt-1">
              Check that the system is ready, then sign off the release.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={fetchStatus}
              disabled={loading}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white text-qa-navy text-sm font-medium border border-qa-border transition"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <button
              onClick={handleDownloadManifest}
              disabled={!statusData}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-qa-accent hover:bg-qa-navy text-white text-sm font-medium shadow-sm transition"
            >
              <Download className="w-4 h-4" />
              Export Manifest
            </button>
          </div>
        </div>

        {/* Quick KPI Strip */}
        {statusData && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-6 pt-6 border-t border-qa-border">
            <div className="bg-qa-bg rounded-lg p-3 border border-qa-border">
              <div className="text-xs text-qa-muted font-medium">Readiness Score</div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-1 flex items-center gap-2">
                {statusData.readinessScore}%
                {allGatesPassed ? <CheckCircle2 className="w-5 h-5 text-emerald-700" /> : <AlertTriangle className="w-5 h-5 text-amber-700" />}
              </div>
            </div>
            <div className="bg-qa-bg rounded-lg p-3 border border-qa-border">
              <div className="text-xs text-qa-muted font-medium">Database response time</div>
              <div className="text-2xl font-extrabold text-qa-navy mt-1 flex items-center gap-2">
                {statusData.dbLatencyMs === null ? "Not measured" : `${statusData.dbLatencyMs} ms`}
                <Zap className="w-4 h-4 text-amber-700" />
              </div>
            </div>
            <div className="bg-qa-bg rounded-lg p-3 border border-qa-border">
              <div className="text-xs text-qa-muted font-medium">Connections open / idle</div>
              <div className="text-2xl font-extrabold text-qa-navy mt-1 flex items-center gap-2">
                {statusData.pool.total} / {statusData.pool.idle}
                <Database className="w-4 h-4 text-qa-accent" />
              </div>
            </div>
            <div className="bg-qa-bg rounded-lg p-3 border border-qa-border">
              <div className="text-xs text-qa-muted font-medium">Release State</div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-1 text-sm flex items-center gap-1.5 uppercase tracking-wide">
                <ShieldCheck className="w-5 h-5 text-emerald-700" />
                {statusData.status.replace(/_/g, " ")}
              </div>
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-center gap-3">
          <AlertTriangle className="w-5 h-5 flex-shrink-0" />
          <div>
            <div className="font-semibold text-sm">Security telemetry unreachable</div>
            <div className="text-xs text-rose-600">{error}</div>
          </div>
        </div>
      )}

      {/* 10 Production Readiness Gates */}
      {statusData && (
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <FileCheck className="w-5 h-5 text-indigo-600" />
                Release checks
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Checked on the server when this page loads, and again when you sign. A failed or untested check blocks sign-off; warnings are recorded.
              </p>
            </div>
            <span className={`px-2.5 py-1 text-xs font-semibold rounded-full ${allGatesPassed ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
              {passedGates} / {totalGates} passed
            </span>
          </div>

          <div className="divide-y divide-slate-100">
            {statusData.checklist.map((item, idx) => (
              <div key={item.id} className="p-4 flex items-start justify-between hover:bg-slate-50/50 transition">
                <div className="flex items-start gap-3">
                  <div className="w-7 h-7 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold text-xs flex-shrink-0 mt-0.5">
                    {idx + 1}
                  </div>
                  <div>
                    <div className="font-semibold text-sm text-slate-900 flex items-center gap-2">
                      {item.name}
                      <span className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded border ${
                        item.status === "passed" ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : item.status === "failed" ? "bg-rose-50 text-rose-700 border-rose-200"
                          : "bg-amber-50 text-amber-800 border-amber-200"}`}>
                        {item.status === "untested" ? "Not tested" : item.status}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 mt-1 font-mono">{item.detail}</div>
                  </div>
                </div>
                {item.status === "passed"
                  ? <CheckCircle2 className="w-5 h-5 text-emerald-500 flex-shrink-0 mt-1" />
                  : <AlertTriangle className={`w-5 h-5 flex-shrink-0 mt-1 ${item.status === "failed" ? "text-rose-600" : "text-amber-500"}`} />}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Grid: Rate Limiting Telemetry & Observability */}
      {statusData && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Rate Limiting Engine */}
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-2">
              <Lock className="w-4 h-4 text-indigo-600" />
              Sliding-Window Rate Limiter Telemetry
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Real-time defense mitigating DDoS, brute-force credential stuffing, and export flooding.
            </p>

            <div className="space-y-3">
              {Object.entries(statusData.rateLimiting.tiers).map(([tier, cfg]) => (
                <div key={tier} className="flex items-center justify-between p-3 rounded-lg bg-slate-50 border border-slate-200/60">
                  <div>
                    <div className="text-xs font-bold text-slate-900 uppercase tracking-wider">{tier} Tier</div>
                    <div className="text-[11px] text-slate-500">Sliding window: {cfg.windowMs / 1000}s</div>
                  </div>
                  <div className="text-right">
                    <span className="px-2 py-1 rounded text-xs font-mono font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                      {cfg.max} req / min
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span>Active client buckets tracked:</span>
              <span className="font-mono font-bold text-slate-900">{statusData.rateLimiting.stats.activeBuckets}</span>
            </div>
          </div>

          {/* Database & System Hygiene */}
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-2">
              <Server className="w-4 h-4 text-emerald-600" />
              PostgreSQL 18 & Runtime Hygiene
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Connection health, zero context leakage, and sub-100ms transactional roundtrips.
            </p>

            <div className="space-y-3">
              <div className="flex items-center justify-between p-3 rounded-lg bg-slate-50 border border-slate-200/60">
                <span className="text-xs text-slate-700 font-medium">Connection Pool Max / Idle</span>
                <span className="text-xs font-mono font-bold text-slate-900">
                  {statusData.pool.total} configured / {statusData.pool.idle} ready
                </span>
              </div>
              <div className="flex items-center justify-between p-3 rounded-lg bg-slate-50 border border-slate-200/60">
                <span className="text-xs text-slate-700 font-medium">Connection Pool Wait Queue</span>
                <span className="text-xs font-mono font-bold text-emerald-600">
                  {statusData.pool.waiting} waiting
                </span>
              </div>
              <div className="flex items-center justify-between p-3 rounded-lg bg-slate-50 border border-slate-200/60">
                <span className="text-xs text-slate-700 font-medium">WORM Immutability Trigger</span>
                <span className="text-xs font-mono font-bold text-slate-900">
                  {auditProtected ? "Switched on" : "Not confirmed"}
                </span>
              </div>
              <div className="flex items-center justify-between p-3 rounded-lg bg-slate-50 border border-slate-200/60">
                <span className="text-xs text-slate-700 font-medium">Content-Security-Policy (CSP)</span>
                <span className="text-xs font-mono font-bold text-slate-900">
                  {headersPresent ? "Present on page responses" : "Not confirmed"}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Production Release Sign-Off Card */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
        <div className="flex items-start justify-between mb-4">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Award className="w-5 h-5 text-amber-500" />
              Digital Production Release Sign-Off (Non-Repudiation)
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Authorizes commercial manufacturing go-live. Generates an HMAC-SHA256 tamper-evident certificate recorded in the immutable audit ledger.
            </p>
          </div>
        </div>

        <form onSubmit={handleSignOff} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Authorized Signer Name</label>
              <input
                type="text"
                value={signerName}
                onChange={(e) => setSignerName(e.target.value)}
                required
                className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Corporate Title / Authority</label>
              <input
                type="text"
                value={signerTitle}
                onChange={(e) => setSignerTitle(e.target.value)}
                required
                className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Release Version Tag</label>
              <input
                type="text"
                value={versionTag}
                placeholder="e.g. v1.2.0"
                onChange={(e) => setVersionTag(e.target.value)}
                required
                className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:outline-none font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Deployment Notes & Verification Statement</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              required
              placeholder="State what you verified for this release and how."
              className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:outline-none"
            />
          </div>

          <SignatureField meaning={`Sign off release ${versionTag || "(add a version tag)"}`} value={password} onChange={setPassword} signerName={signerDefaultName}/>

          {signOffError && <p role="alert" className="border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{signOffError}</p>}
          {hasFailedGates && <p role="status" className="text-sm text-rose-700">Sign-off is unavailable until every failed or untested check is resolved.</p>}

          <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-xs text-slate-500 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-slate-400" />
              Signed action will be recorded as <code className="font-mono text-indigo-600">PRODUCTION_RELEASE_SIGNED_OFF</code>
            </div>

            <button
              type="submit"
              disabled={signing || !password || !statusData || hasFailedGates}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-md transition disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              {signing ? "Cryptographically Signing..." : "Sign & Authorize Production Release"}
            </button>
          </div>
        </form>
      </div>

      {/* Production Release Certificate Modal */}
      {showCertModal && certificate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto border border-slate-200">
            {/* Modal Header */}
            <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Award className="w-5 h-5 text-amber-400" />
                <h3 className="font-bold text-sm">Official Production Release Certificate</h3>
              </div>
              <button
                onClick={() => setShowCertModal(false)}
                className="text-slate-400 hover:text-white text-xs px-2 py-1 rounded"
              >
                Close
              </button>
            </div>

            {/* Certificate Body (Printable) */}
            <div className="p-8 space-y-6 bg-slate-50/50">
              <div className="text-center border-b border-slate-200 pb-6">
                <div className="text-xs uppercase tracking-widest text-slate-400 font-bold">QA Management System</div>
                <h2 className="text-xl font-extrabold text-slate-900 mt-1">CERTIFICATE OF PRODUCTION RELEASE</h2>
                <div className="text-xs text-slate-700 font-bold mt-1">
                  {certificate.readinessCheck}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 text-xs">
                <div>
                  <span className="text-slate-400 block">Certificate ID:</span>
                  <span className="font-mono font-bold text-slate-900">{certificate.certificateId}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">Authorized Release Tag:</span>
                  <span className="font-mono font-bold text-indigo-600">{certificate.versionTag}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">Authorized Signer:</span>
                  <span className="font-bold text-slate-900">{certificate.signerName}</span>
                  <span className="text-slate-500 block">{certificate.signerTitle}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">Sign-Off Timestamp:</span>
                  <span className="font-mono text-slate-700">{new Date(certificate.timestamp).toLocaleString()}</span>
                </div>
              </div>

              <div className="p-3 bg-white rounded-lg border border-slate-200 text-xs">
                <span className="text-slate-400 block mb-1">Deployment Statement:</span>
                <p className="text-slate-700 italic">&ldquo;{certificate.notes}&rdquo;</p>
              </div>

              <div className="p-3 bg-white rounded-lg border border-slate-200 text-xs">
                <span className="text-slate-600 block mb-2">Checks run {new Date(certificate.checkedAt).toLocaleString()}:</span>
                <ul className="space-y-1.5">{certificate.checks.map((check) => <li key={check.id} className="flex items-start justify-between gap-3">
                  <span><strong className="text-slate-900">{check.name}</strong><span className="block text-slate-600">{check.detail}</span></span>
                  <span className={`font-bold capitalize ${check.status === "passed" ? "text-emerald-700" : "text-amber-800"}`}>{check.status}</span>
                </li>)}</ul>
              </div>

              <div className="p-3 bg-slate-100 rounded-lg border border-slate-200 text-xs font-mono break-all">
                <span className="text-slate-400 block text-[10px] uppercase font-bold mb-1">
                  Tamper-Evident HMAC-SHA256 Digital Signature:
                </span>
                <span className="text-indigo-700 font-bold">{certificate.digitalSignature}</span>
              </div>
            </div>

            {/* Modal Actions */}
            <div className="px-6 py-4 bg-slate-100 border-t border-slate-200 flex items-center justify-between">
              <button
                onClick={() => window.print()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-bold hover:bg-slate-50"
              >
                <Printer className="w-4 h-4" />
                Print Certificate
              </button>
              <button
                onClick={() => setShowCertModal(false)}
                className="px-5 py-2 rounded-lg bg-qa-accent text-white text-xs font-bold hover:bg-qa-navy"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
