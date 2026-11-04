"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  ShieldCheck,
  Building2,
  Layers,
  ClipboardCheck,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  FileSpreadsheet,
  Users,
  LogOut,
  Plus,
  RefreshCw,
  Menu,
  X,
  History,
  Lock,
  ChevronDown
} from "lucide-react";

interface UserProfile {
  userId: string;
  email: string;
  fullName: string;
  tenantId: string | null;
  tenantName: string | null;
  roleId: string;
  isSuperAdmin: boolean;
}

interface TenantItem {
  tenant_id: string;
  tenant_name: string;
  tenant_code: string;
  role_id: string;
}

interface FloorItem {
  id: string;
  name: string;
  code: string;
  description: string | null;
  status: string;
  created_at: string;
}

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [tenants, setTenants] = useState<TenantItem[]>([]);
  const [floors, setFloors] = useState<FloorItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [switchingTenant, setSwitchingTenant] = useState(false);

  // New floor form modal
  const [showAddFloor, setShowAddFloor] = useState(false);
  const [newFloorName, setNewFloorName] = useState("");
  const [newFloorCode, setNewFloorCode] = useState("");
  const [newFloorDesc, setNewFloorDesc] = useState("");
  const [floorError, setFloorError] = useState<string | null>(null);
  const [addingFloor, setAddingFloor] = useState(false);

  // Fetch current session and tenant data
  const loadSession = async () => {
    try {
      const res = await fetch("/api/auth/me");
      if (!res.ok) {
        router.push("/login");
        return;
      }
      const data = await res.json();
      setUser(data.user);
      setTenants(data.availableTenants || []);

      // Fetch floors for active tenant
      const floorRes = await fetch("/api/floors");
      if (floorRes.ok) {
        const floorData = await floorRes.json();
        setFloors(floorData.floors || []);
      }
    } catch {
      router.push("/login");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSession();
  }, []);

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  };

  const handleSwitchTenant = async (targetTenantId: string) => {
    if (targetTenantId === user?.tenantId) return;
    setSwitchingTenant(true);
    try {
      const res = await fetch("/api/auth/switch-tenant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetTenantId }),
      });
      if (res.ok) {
        await loadSession();
      }
    } finally {
      setSwitchingTenant(false);
    }
  };

  const handleCreateFloor = async (e: React.FormEvent) => {
    e.preventDefault();
    setFloorError(null);
    setAddingFloor(true);

    try {
      const res = await fetch("/api/floors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newFloorName,
          code: newFloorCode,
          description: newFloorDesc || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setFloorError(data.error || "Failed to create floor");
        return;
      }

      setNewFloorName("");
      setNewFloorCode("");
      setNewFloorDesc("");
      setShowAddFloor(false);

      // Refresh floors list
      const floorRes = await fetch("/api/floors");
      if (floorRes.ok) {
        const floorData = await floorRes.json();
        setFloors(floorData.floors || []);
      }
    } catch {
      setFloorError("Error communicating with server.");
    } finally {
      setAddingFloor(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-qa-bg flex items-center justify-center">
        <div className="flex items-center gap-3 text-qa-navy font-medium">
          <RefreshCw className="w-5 h-5 animate-spin text-qa-accent" />
          <span>Loading secure tenant workspace...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-qa-bg flex flex-col">
      {/* Top Application Bar */}
      <header className="bg-qa-navy text-white border-b border-slate-700 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          {/* Left: Brand & Mobile Toggle */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="md:hidden p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-qa-blue focus:outline-none"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>

            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-qa-accent flex items-center justify-center text-white shadow">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <span className="font-bold text-base tracking-tight block leading-tight">QA Management</span>
                <span className="text-[10px] text-slate-300 font-mono tracking-wider uppercase block">Enterprise Multi-Tenant</span>
              </div>
            </div>
          </div>

          {/* Right: Tenant Switcher, Profile & Logout */}
          <div className="flex items-center gap-3">
            {/* Tenant Switcher Dropdown */}
            {tenants.length > 1 && (
              <div className="relative">
                <select
                  value={user?.tenantId || ""}
                  onChange={(e) => handleSwitchTenant(e.target.value)}
                  disabled={switchingTenant}
                  className="bg-qa-blue text-white text-xs font-semibold py-1.5 px-3 pr-8 rounded-lg border border-slate-600 focus:outline-none focus:ring-1 focus:ring-qa-accent appearance-none cursor-pointer"
                >
                  {tenants.map((t) => (
                    <option key={t.tenant_id} value={t.tenant_id}>
                      {t.tenant_name} ({t.tenant_code})
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-slate-300 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            )}

            {/* Active Role Badge */}
            <div className="hidden sm:inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-slate-800 text-slate-200 border border-slate-600">
              <span className="w-1.5 h-1.5 rounded-full bg-qa-success mr-1.5"></span>
              {user?.roleId}
            </div>

            {/* User Profile */}
            <div className="text-right hidden sm:block">
              <div className="text-xs font-semibold text-white leading-tight">{user?.fullName}</div>
              <div className="text-[11px] text-slate-300 leading-tight">{user?.email}</div>
            </div>

            {/* Logout Button */}
            <button
              onClick={handleLogout}
              title="Sign Out"
              className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-qa-blue transition"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Body Layout: Sidebar + Workspace */}
      <div className="flex-1 flex max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 gap-6">
        {/* Sidebar Navigation (Desktop) */}
        <aside className="w-64 shrink-0 hidden md:block">
          <div className="bg-qa-surface border border-qa-border rounded-xl shadow-sm p-4 sticky top-22">
            {/* Active Company Card */}
            <div className="p-3 bg-qa-bg rounded-lg border border-qa-border mb-4">
              <div className="flex items-center gap-2 text-qa-navy font-semibold text-xs mb-1">
                <Building2 className="w-3.5 h-3.5 text-qa-accent" />
                <span>Active Company</span>
              </div>
              <div className="text-sm font-bold text-qa-navy truncate">{user?.tenantName || "Platform View"}</div>
              <div className="text-[11px] text-qa-muted font-mono mt-0.5">ID: {user?.tenantId?.slice(0, 8)}...</div>
            </div>

            {/* Navigation Sections */}
            <div className="space-y-4">
              <div>
                <div className="text-[10px] font-bold text-qa-muted uppercase tracking-wider px-2 mb-1.5">
                  Phase 1 — QC Modules
                </div>
                <nav className="space-y-1">
                  <a href="#dashboard" className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold bg-qa-navy text-white">
                    <Layers className="w-4 h-4" />
                    <span>Workspace & Security</span>
                  </a>
                  <div className="flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium text-qa-muted hover:bg-qa-bg transition cursor-not-allowed">
                    <span className="flex items-center gap-2.5">
                      <ClipboardCheck className="w-4 h-4" />
                      <span>Inline QC</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-qa-accent font-semibold">M4</span>
                  </div>
                  <div className="flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium text-qa-muted hover:bg-qa-bg transition cursor-not-allowed">
                    <span className="flex items-center gap-2.5">
                      <ClipboardCheck className="w-4 h-4" />
                      <span>Midline QC</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-qa-accent font-semibold">M7</span>
                  </div>
                  <div className="flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium text-qa-muted hover:bg-qa-bg transition cursor-not-allowed">
                    <span className="flex items-center gap-2.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Final QC</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-qa-accent font-semibold">M8</span>
                  </div>
                  <div className="flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium text-qa-muted hover:bg-qa-bg transition cursor-not-allowed">
                    <span className="flex items-center gap-2.5">
                      <RotateCcw className="w-4 h-4" />
                      <span>Rework Orders</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-qa-accent font-semibold">M6</span>
                  </div>
                </nav>
              </div>

              <div>
                <div className="text-[10px] font-bold text-qa-muted uppercase tracking-wider px-2 mb-1.5">
                  Master Data & Admin
                </div>
                <nav className="space-y-1">
                  <a href="#floors" className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-qa-text hover:bg-qa-bg transition">
                    <Building2 className="w-4 h-4 text-qa-accent" />
                    <span>Factory Floors (Active)</span>
                  </a>
                  <div className="flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium text-qa-muted hover:bg-qa-bg transition cursor-not-allowed">
                    <span className="flex items-center gap-2.5">
                      <FileSpreadsheet className="w-4 h-4" />
                      <span>Products & CAD</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-qa-muted font-semibold">M3</span>
                  </div>
                  <div className="flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium text-qa-muted hover:bg-qa-bg transition cursor-not-allowed">
                    <span className="flex items-center gap-2.5">
                      <Users className="w-4 h-4" />
                      <span>Team & Roles</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-qa-muted font-semibold">M2</span>
                  </div>
                </nav>
              </div>

              {/* Phase 2 Architecture Notice */}
              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-qa-warning leading-snug">
                <span className="font-semibold block mb-0.5">Phase 2 Defers:</span>
                Raw Material QC, Component QC, Assembled White Goods QC are architecturally preserved for Phase 2.
              </div>
            </div>
          </div>
        </aside>

        {/* Main Content Workspace */}
        <main className="flex-1 space-y-6">
          {/* Milestone 1 Architecture Status Banner */}
          <div className="bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-qa-border">
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-xl font-bold text-qa-navy tracking-tight">Milestone 1 Architecture Baseline</h1>
                  <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-emerald-50 text-qa-success border border-emerald-200">
                    Live Verified
                  </span>
                </div>
                <p className="text-xs text-qa-muted mt-1">
                  Tenant Isolation • PostgreSQL 18 Row-Level Security • Argon2id Sessions • Append-Only Audit Logging
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={loadSession}
                  className="px-3 py-1.5 text-xs font-medium bg-qa-bg hover:bg-slate-100 border border-qa-border rounded-lg text-qa-text flex items-center gap-1.5 transition"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Refresh Context</span>
                </button>
              </div>
            </div>

            {/* 4 Pillars of M1 Foundation */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
              <div className="p-3 rounded-lg bg-slate-50 border border-qa-border">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-qa-navy mb-1">
                  <Lock className="w-3.5 h-3.5 text-qa-accent" />
                  <span>PostgreSQL RLS</span>
                </div>
                <div className="text-xs text-qa-success font-medium flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>FORCED on all tables</span>
                </div>
                <div className="text-[11px] text-qa-muted mt-1">Restricted role qa_app_user cannot bypass RLS</div>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-qa-border">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-qa-navy mb-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-qa-accent" />
                  <span>Argon2id Hashing</span>
                </div>
                <div className="text-xs text-qa-success font-medium flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>OWASP 64MB / 3 iter</span>
                </div>
                <div className="text-[11px] text-qa-muted mt-1">Vetted @node-rs/argon2 native implementation</div>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-qa-border">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-qa-navy mb-1">
                  <History className="w-3.5 h-3.5 text-qa-accent" />
                  <span>Append-Only Audit</span>
                </div>
                <div className="text-xs text-qa-success font-medium flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>Trigger Blocked</span>
                </div>
                <div className="text-[11px] text-qa-muted mt-1">UPDATE / DELETE unconditionally rejected</div>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-qa-border">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-qa-navy mb-1">
                  <Layers className="w-3.5 h-3.5 text-qa-accent" />
                  <span>Pool Reuse Isolation</span>
                </div>
                <div className="text-xs text-qa-success font-medium flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>Zero Leakage</span>
                </div>
                <div className="text-[11px] text-qa-muted mt-1">SET LOCAL + Reset on client release</div>
              </div>
            </div>
          </div>

          {/* Interactive RLS Demonstration Card: Tenant Factory Floors */}
          <div id="floors" className="bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-qa-border">
              <div>
                <div className="flex items-center gap-2">
                  <Building2 className="w-5 h-5 text-qa-accent" />
                  <h2 className="text-base font-semibold text-qa-navy">Factory Floors (Live RLS Isolation)</h2>
                </div>
                <p className="text-xs text-qa-muted mt-0.5">
                  Records below are isolated strictly to <span className="font-semibold text-qa-navy">{user?.tenantName}</span> via PostgreSQL Row-Level Security.
                </p>
              </div>

              <button
                onClick={() => setShowAddFloor(true)}
                className="px-3 py-1.5 bg-qa-navy hover:bg-qa-blue text-white text-xs font-medium rounded-lg shadow-sm flex items-center gap-1.5 transition self-start sm:self-auto cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Floor</span>
              </button>
            </div>

            {/* Modal for adding floor */}
            {showAddFloor && (
              <form onSubmit={handleCreateFloor} className="mt-4 p-4 rounded-lg bg-qa-bg border border-qa-border space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-qa-navy uppercase tracking-wider">Create Floor for {user?.tenantName}</span>
                  <button type="button" onClick={() => setShowAddFloor(false)} className="text-qa-muted hover:text-qa-text">
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {floorError && (
                  <div className="p-2 text-xs bg-red-50 text-qa-danger border border-red-200 rounded">
                    {floorError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-qa-text mb-1">Floor Name</label>
                    <input
                      type="text"
                      required
                      value={newFloorName}
                      onChange={(e) => setNewFloorName(e.target.value)}
                      placeholder="e.g. Polishing & Buffing Floor"
                      className="w-full text-xs p-2 bg-white border border-qa-border rounded focus:outline-none focus:ring-1 focus:ring-qa-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-qa-text mb-1">Floor Code</label>
                    <input
                      type="text"
                      required
                      value={newFloorCode}
                      onChange={(e) => setNewFloorCode(e.target.value)}
                      placeholder="e.g. FL-03"
                      className="w-full text-xs p-2 bg-white border border-qa-border rounded focus:outline-none focus:ring-1 focus:ring-qa-accent uppercase"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-qa-text mb-1">Description (Optional)</label>
                  <input
                    type="text"
                    value={newFloorDesc}
                    onChange={(e) => setNewFloorDesc(e.target.value)}
                    placeholder="Floor operations, lines, or supervisor details"
                    className="w-full text-xs p-2 bg-white border border-qa-border rounded focus:outline-none focus:ring-1 focus:ring-qa-accent"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAddFloor(false)}
                    className="px-3 py-1.5 text-xs text-qa-muted hover:text-qa-text"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={addingFloor}
                    className="px-3 py-1.5 bg-qa-accent hover:bg-blue-600 text-white text-xs font-semibold rounded disabled:opacity-50"
                  >
                    {addingFloor ? "Creating..." : "Save Floor"}
                  </button>
                </div>
              </form>
            )}

            {/* Floor List Table */}
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-qa-border bg-slate-50 text-qa-muted uppercase text-[10px] tracking-wider">
                    <th className="py-2.5 px-3">Floor Code</th>
                    <th className="py-2.5 px-3">Floor Name</th>
                    <th className="py-2.5 px-3">Description</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Tenant Isolation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-qa-border">
                  {floors.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-qa-muted italic">
                        No factory floors created yet for this company. Click "Add Floor" above.
                      </td>
                    </tr>
                  ) : (
                    floors.map((f) => (
                      <tr key={f.id} className="hover:bg-slate-50 transition">
                        <td className="py-2.5 px-3 font-mono font-bold text-qa-navy">{f.code}</td>
                        <td className="py-2.5 px-3 font-medium text-qa-text">{f.name}</td>
                        <td className="py-2.5 px-3 text-qa-muted">{f.description || "—"}</td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-qa-success border border-emerald-200">
                            {f.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="inline-flex items-center gap-1 text-[11px] text-qa-accent font-medium">
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Scoped to {user?.tenantName}</span>
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="mt-3 p-2.5 bg-blue-50 border border-blue-200 rounded-lg text-xs text-qa-blue flex items-center justify-between">
              <span>
                💡 <strong>Try Switching Companies:</strong> Switch to another company in the top-right dropdown. The floors above will instantly update to show ONLY that company&apos;s data!
              </span>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
