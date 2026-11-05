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
  Lock,
  ChevronDown,
  Mail,
  Phone,
  MapPin,
  HardDrive,
  Edit2,
  UserPlus,
  ShieldAlert,
  Search,
  Filter,
  Check,
  Trash2,
  Settings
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
  department_count?: number;
  assigned_user_count?: number;
  departments?: { id: string; name: string; code: string }[];
  created_at: string;
}

interface CompanyDetails {
  id: string;
  code: string;
  name: string;
  domain: string | null;
  logo_url: string | null;
  watermark_text: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  storage_allocation_mb: number;
  member_count: number;
  floor_count: number;
  department_count: number;
}

interface UserMember {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  user_status: string;
  mfa_enabled: boolean;
  role_id: string;
  role_name: string;
  role_description?: string;
  membership_status: string;
  joined_at: string;
  assigned_floors: { id: string; name: string; code: string }[];
}

interface RoleDefinitionItem {
  id: string;
  name: string;
  description: string;
  isAssignable: boolean;
}

export function DashboardShell({ initialTab = "overview" }: { initialTab?: "overview" | "team" | "company" | "floors" }) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<"overview" | "team" | "company" | "floors">(initialTab);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [tenants, setTenants] = useState<TenantItem[]>([]);
  const [floors, setFloors] = useState<FloorItem[]>([]);
  const [company, setCompany] = useState<CompanyDetails | null>(null);
  const [teamMembers, setTeamMembers] = useState<UserMember[]>([]);
  const [availableRoles, setAvailableRoles] = useState<RoleDefinitionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [switchingTenant, setSwitchingTenant] = useState(false);

  // Notifications
  const [toastMessage, setToastMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Search & Filter for Team tab
  const [userSearch, setUserSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("ALL");

  // Add Floor Modal
  const [showAddFloor, setShowAddFloor] = useState(false);
  const [newFloorName, setNewFloorName] = useState("");
  const [newFloorCode, setNewFloorCode] = useState("");
  const [newFloorDesc, setNewFloorDesc] = useState("");
  const [floorError, setFloorError] = useState<string | null>(null);
  const [addingFloor, setAddingFloor] = useState(false);

  // Add Department Modal
  const [showAddDept, setShowAddDept] = useState(false);
  const [targetFloorId, setTargetFloorId] = useState<string>("");
  const [newDeptName, setNewDeptName] = useState("");
  const [newDeptCode, setNewDeptCode] = useState("");
  const [newDeptDesc, setNewDeptDesc] = useState("");
  const [deptError, setDeptError] = useState<string | null>(null);
  const [addingDept, setAddingDept] = useState(false);

  // Invite User Modal
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteFullName, setInviteFullName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [invitePassword, setInvitePassword] = useState("Inspect2026!");
  const [inviteRoleId, setInviteRoleId] = useState("QA_INSPECTOR");
  const [inviteFloorIds, setInviteFloorIds] = useState<string[]>([]);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [invitingUser, setInvitingUser] = useState(false);

  // Edit User Modal
  const [editingUser, setEditingUser] = useState<UserMember | null>(null);
  const [editRoleId, setEditRoleId] = useState("");
  const [editStatus, setEditStatus] = useState<"active" | "suspended" | "disabled">("active");
  const [editFloorIds, setEditFloorIds] = useState<string[]>([]);
  const [savingUser, setSavingUser] = useState(false);

  // Company Profile Form
  const [companyName, setCompanyName] = useState("");
  const [companyWatermark, setCompanyWatermark] = useState("");
  const [companyPhone, setCompanyPhone] = useState("");
  const [companyEmail, setCompanyEmail] = useState("");
  const [companyAddress, setCompanyAddress] = useState("");
  const [savingCompany, setSavingCompany] = useState(false);

  const showToast = (type: "success" | "error", text: string) => {
    setToastMessage({ type, text });
    setTimeout(() => setToastMessage(null), 4000);
  };

  // Fetch initial session & tenant data
  const loadData = async () => {
    try {
      const res = await fetch("/api/auth/me");
      if (!res.ok) {
        router.push("/login");
        return;
      }
      const data = await res.json();
      setUser(data.user);
      setTenants(data.availableTenants || []);

      // Concurrently fetch company profile, floors, users, and roles
      const [compRes, floorRes, usersRes, rolesRes] = await Promise.all([
        fetch("/api/company"),
        fetch("/api/floors"),
        fetch("/api/users"),
        fetch("/api/roles"),
      ]);

      if (compRes.ok) {
        const compData = await compRes.json();
        setCompany(compData.company);
        setCompanyName(compData.company.name || "");
        setCompanyWatermark(compData.company.watermark_text || "");
        setCompanyPhone(compData.company.phone || "");
        setCompanyEmail(compData.company.email || "");
        setCompanyAddress(compData.company.address || "");
      }

      if (floorRes.ok) {
        const floorData = await floorRes.json();
        setFloors(floorData.floors || []);
        if (floorData.floors?.length > 0 && !targetFloorId) {
          setTargetFloorId(floorData.floors[0].id);
        }
      }

      if (usersRes.ok) {
        const usersData = await usersRes.json();
        setTeamMembers(usersData.users || []);
      }

      if (rolesRes.ok) {
        const rolesData = await rolesRes.json();
        setAvailableRoles(rolesData.roles || []);
      }
    } catch {
      router.push("/login");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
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
        await loadData();
        showToast("success", "Tenant switched successfully.");
      }
    } finally {
      setSwitchingTenant(false);
    }
  };

  // Floor creation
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
      showToast("success", `Factory Floor '${newFloorCode.toUpperCase()}' created.`);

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

  // Department creation
  const handleCreateDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeptError(null);
    setAddingDept(true);

    try {
      const res = await fetch("/api/departments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          floorId: targetFloorId || undefined,
          name: newDeptName,
          code: newDeptCode,
          description: newDeptDesc || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setDeptError(data.error || "Failed to create department");
        return;
      }

      setNewDeptName("");
      setNewDeptCode("");
      setNewDeptDesc("");
      setShowAddDept(false);
      showToast("success", `Department '${newDeptCode.toUpperCase()}' created.`);

      const floorRes = await fetch("/api/floors");
      if (floorRes.ok) {
        const floorData = await floorRes.json();
        setFloors(floorData.floors || []);
      }
    } catch {
      setDeptError("Error communicating with server.");
    } finally {
      setAddingDept(false);
    }
  };

  // Invite / Provision User
  const handleInviteUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviteError(null);
    setInvitingUser(true);

    try {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: inviteFullName,
          email: inviteEmail,
          initialPassword: invitePassword,
          roleId: inviteRoleId,
          floorIds: inviteFloorIds,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setInviteError(data.error || "Failed to provision member");
        return;
      }

      setInviteFullName("");
      setInviteEmail("");
      setInviteFloorIds([]);
      setShowInviteModal(false);
      showToast("success", `Member '${data.user.email}' provisioned with role ${data.user.roleId}.`);

      const usersRes = await fetch("/api/users");
      if (usersRes.ok) {
        const usersData = await usersRes.json();
        setTeamMembers(usersData.users || []);
      }
    } catch {
      setInviteError("Error communicating with server.");
    } finally {
      setInvitingUser(false);
    }
  };

  // Open Edit User Modal
  const openEditUser = (member: UserMember) => {
    setEditingUser(member);
    setEditRoleId(member.role_id);
    setEditStatus((member.membership_status as "active" | "suspended" | "disabled") || "active");
    setEditFloorIds(member.assigned_floors.map((f) => f.id));
  };

  // Save User Edit
  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setSavingUser(true);

    try {
      const res = await fetch(`/api/users/${editingUser.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roleId: editRoleId,
          status: editStatus,
          floorIds: editFloorIds,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        showToast("error", data.error || "Failed to update member");
        return;
      }

      setEditingUser(null);
      showToast("success", `Member '${editingUser.full_name}' updated.`);

      const usersRes = await fetch("/api/users");
      if (usersRes.ok) {
        const usersData = await usersRes.json();
        setTeamMembers(usersData.users || []);
      }
    } catch {
      showToast("error", "Error saving user updates.");
    } finally {
      setSavingUser(false);
    }
  };

  // Save Company Settings & Watermark
  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCompany(true);

    try {
      const res = await fetch("/api/company", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: companyName,
          watermarkText: companyWatermark,
          phone: companyPhone,
          email: companyEmail,
          address: companyAddress,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        showToast("error", data.error || "Failed to update company");
        return;
      }

      setCompany(data.company);
      showToast("success", "Company profile and QC watermark settings saved.");
    } catch {
      showToast("error", "Error updating company profile.");
    } finally {
      setSavingCompany(false);
    }
  };

  // Filtered members
  const filteredMembers = teamMembers.filter((m) => {
    const matchesSearch =
      m.full_name.toLowerCase().includes(userSearch.toLowerCase()) ||
      m.email.toLowerCase().includes(userSearch.toLowerCase());
    const matchesRole = roleFilter === "ALL" || m.role_id === roleFilter;
    return matchesSearch && matchesRole;
  });

  const getRoleBadge = (roleId: string) => {
    switch (roleId) {
      case "COMPANY_ADMIN":
        return <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">Company Admin</span>;
      case "QA_MANAGER":
        return <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-blue-50 text-qa-accent border border-blue-200">QA Manager</span>;
      case "QA_INSPECTOR":
        return <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-50 text-qa-success border border-emerald-200">QA Inspector</span>;
      case "PRODUCTION_SUPERVISOR":
        return <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 text-qa-warning border border-amber-200">Production Supv</span>;
      case "AUDITOR":
        return <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-300">Auditor / Read</span>;
      default:
        return <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-600">{roleId}</span>;
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-qa-bg flex items-center justify-center">
        <div className="flex items-center gap-3 text-qa-navy font-medium">
          <RefreshCw className="w-5 h-5 animate-spin text-qa-accent" />
          <span>Loading secure enterprise workspace...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-qa-bg flex flex-col font-sans">
      {/* Toast Alert */}
      {toastMessage && (
        <div className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-lg shadow-lg flex items-center gap-2.5 text-sm font-semibold transition ${
          toastMessage.type === "success" ? "bg-qa-navy text-white border-l-4 border-qa-success" : "bg-red-900 text-white border-l-4 border-red-500"
        }`}>
          {toastMessage.type === "success" ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <AlertTriangle className="w-4 h-4 text-red-400" />}
          <span>{toastMessage.text}</span>
        </div>
      )}

      {/* Top Application Bar */}
      <header className="bg-qa-navy text-white border-b border-slate-700 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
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
                <span className="text-[10px] text-slate-300 font-mono tracking-wider uppercase block">
                  {company?.code ? `Tenant: ${company.code}` : "Enterprise Multi-Tenant"}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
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

            <div className="hidden sm:inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-slate-800 text-slate-200 border border-slate-600">
              <span className="w-1.5 h-1.5 rounded-full bg-qa-success mr-1.5"></span>
              {user?.roleId}
            </div>

            <div className="text-right hidden sm:block">
              <div className="text-xs font-semibold text-white leading-tight">{user?.fullName}</div>
              <div className="text-[11px] text-slate-300 leading-tight">{user?.email}</div>
            </div>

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
            <div className="p-3 bg-qa-bg rounded-lg border border-qa-border mb-4">
              <div className="flex items-center gap-2 text-qa-navy font-semibold text-xs mb-1">
                <Building2 className="w-3.5 h-3.5 text-qa-accent" />
                <span>Active Company</span>
              </div>
              <div className="text-sm font-bold text-qa-navy truncate">{user?.tenantName || "Platform View"}</div>
              <div className="text-[11px] text-qa-muted font-mono mt-0.5">ID: {user?.tenantId?.slice(0, 8)}...</div>
            </div>

            <div className="space-y-4">
              <div>
                <div className="text-[10px] font-bold text-qa-muted uppercase tracking-wider px-2 mb-1.5">
                  Core Modules & Admin (M2)
                </div>
                <nav className="space-y-1">
                  <button
                    onClick={() => setActiveTab("overview")}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold transition ${
                      activeTab === "overview" ? "bg-qa-navy text-white shadow-sm" : "text-qa-text hover:bg-qa-bg"
                    }`}
                  >
                    <Layers className="w-4 h-4" />
                    <span>Workspace & Security</span>
                  </button>

                  <button
                    onClick={() => setActiveTab("team")}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-semibold transition ${
                      activeTab === "team" ? "bg-qa-navy text-white shadow-sm" : "text-qa-text hover:bg-qa-bg"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Users className="w-4 h-4" />
                      <span>Team & Users</span>
                    </span>
                    <span className={`text-[10px] px-1.5 py-0.2 rounded font-bold ${activeTab === "team" ? "bg-qa-accent text-white" : "bg-slate-100 text-slate-600"}`}>
                      {teamMembers.length}
                    </span>
                  </button>

                  <button
                    onClick={() => setActiveTab("company")}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold transition ${
                      activeTab === "company" ? "bg-qa-navy text-white shadow-sm" : "text-qa-text hover:bg-qa-bg"
                    }`}
                  >
                    <Settings className="w-4 h-4" />
                    <span>Company & Branding</span>
                  </button>

                  <button
                    onClick={() => setActiveTab("floors")}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-semibold transition ${
                      activeTab === "floors" ? "bg-qa-navy text-white shadow-sm" : "text-qa-text hover:bg-qa-bg"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Building2 className="w-4 h-4" />
                      <span>Factory Floors</span>
                    </span>
                    <span className={`text-[10px] px-1.5 py-0.2 rounded font-bold ${activeTab === "floors" ? "bg-qa-accent text-white" : "bg-slate-100 text-slate-600"}`}>
                      {floors.length}
                    </span>
                  </button>
                </nav>
              </div>

              <div>
                <div className="text-[10px] font-bold text-qa-muted uppercase tracking-wider px-2 mb-1.5">
                  Phase 1 — Upcoming Modules
                </div>
                <div className="space-y-1 text-qa-muted text-xs">
                  <div className="flex items-center justify-between px-3 py-2 rounded-lg hover:bg-qa-bg transition cursor-not-allowed">
                    <span className="flex items-center gap-2.5">
                      <FileSpreadsheet className="w-4 h-4" />
                      <span>Products & CAD</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-semibold">M3</span>
                  </div>
                  <div className="flex items-center justify-between px-3 py-2 rounded-lg hover:bg-qa-bg transition cursor-not-allowed">
                    <span className="flex items-center gap-2.5">
                      <ClipboardCheck className="w-4 h-4" />
                      <span>Inline QC (First 5)</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-qa-accent font-semibold">M4</span>
                  </div>
                  <div className="flex items-center justify-between px-3 py-2 rounded-lg hover:bg-qa-bg transition cursor-not-allowed">
                    <span className="flex items-center gap-2.5">
                      <RotateCcw className="w-4 h-4" />
                      <span>Rework Orders</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-qa-accent font-semibold">M6</span>
                  </div>
                  <div className="flex items-center justify-between px-3 py-2 rounded-lg hover:bg-qa-bg transition cursor-not-allowed">
                    <span className="flex items-center gap-2.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Final QC & Dispatch</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-qa-accent font-semibold">M8</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </aside>

        {/* Workspace Content Area */}
        <main className="flex-1 min-w-0">
          {/* TAB 1: WORKSPACE & SECURITY OVERVIEW */}
          {activeTab === "overview" && (
            <div className="space-y-6">
              <div className="bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-50 text-qa-success border border-emerald-200">
                        PostgreSQL RLS FORCED
                      </span>
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-blue-50 text-qa-accent border border-blue-200">
                        Argon2id Session Verified
                      </span>
                    </div>
                    <h1 className="text-xl font-bold text-qa-navy mt-2 tracking-tight">
                      {company?.name || user?.tenantName || "Enterprise Workspace"}
                    </h1>
                    <p className="text-xs text-qa-muted mt-1 max-w-2xl">
                      Multi-tenant security boundaries are strictly enforced. All database queries execute under restricted database role <code className="bg-slate-100 px-1 py-0.5 rounded text-qa-navy font-mono">qa_app_user</code> with session-scoped tenant isolation.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-5 pt-5 border-t border-qa-border">
                  <div className="bg-qa-bg p-3.5 rounded-lg border border-qa-border">
                    <div className="text-[11px] font-semibold text-qa-muted uppercase tracking-wider">Team Members</div>
                    <div className="text-2xl font-bold text-qa-navy mt-1">{teamMembers.length}</div>
                    <div className="text-[10px] text-qa-success mt-0.5 font-medium">RBAC Isolated</div>
                  </div>
                  <div className="bg-qa-bg p-3.5 rounded-lg border border-qa-border">
                    <div className="text-[11px] font-semibold text-qa-muted uppercase tracking-wider">Factory Floors</div>
                    <div className="text-2xl font-bold text-qa-navy mt-1">{floors.length}</div>
                    <div className="text-[10px] text-qa-accent mt-0.5 font-medium">Tenant Partitioned</div>
                  </div>
                  <div className="bg-qa-bg p-3.5 rounded-lg border border-qa-border">
                    <div className="text-[11px] font-semibold text-qa-muted uppercase tracking-wider">Departments</div>
                    <div className="text-2xl font-bold text-qa-navy mt-1">{company?.department_count || 0}</div>
                    <div className="text-[10px] text-qa-muted mt-0.5 font-medium">Sub-floor hierarchy</div>
                  </div>
                  <div className="bg-qa-bg p-3.5 rounded-lg border border-qa-border">
                    <div className="text-[11px] font-semibold text-qa-muted uppercase tracking-wider">Storage Quota</div>
                    <div className="text-2xl font-bold text-qa-navy mt-1">{company?.storage_allocation_mb || 10240} MB</div>
                    <div className="text-[10px] text-qa-success mt-0.5 font-medium">Encrypted Evidence</div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm">
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-sm font-bold text-qa-navy">QC Inspection Watermark</h2>
                    <button
                      onClick={() => setActiveTab("company")}
                      className="text-xs font-semibold text-qa-accent hover:underline flex items-center gap-1"
                    >
                      <Edit2 className="w-3 h-3" />
                      Configure
                    </button>
                  </div>
                  <p className="text-xs text-qa-muted mb-3">
                    Applied automatically to all captured inspection evidence photos to guarantee non-repudiation.
                  </p>
                  <div className="p-3 bg-slate-900 text-emerald-400 font-mono text-xs rounded-lg border border-slate-700 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-400" />
                    <span className="truncate">{company?.watermark_text || "CONFIDENTIAL — QA INSPECTION"}</span>
                  </div>
                </div>

                <div className="bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm">
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-sm font-bold text-qa-navy">Quick Provisioning</h2>
                    <span className="text-[11px] font-medium text-qa-muted">Milestone 2</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      onClick={() => { setActiveTab("team"); setShowInviteModal(true); }}
                      className="p-3 rounded-lg border border-qa-border bg-qa-bg hover:bg-slate-100 transition text-left"
                    >
                      <UserPlus className="w-4 h-4 text-qa-accent mb-1.5" />
                      <div className="text-xs font-bold text-qa-navy">Invite Personnel</div>
                      <div className="text-[10px] text-qa-muted">Provision inspectors & supervisors</div>
                    </button>
                    <button
                      onClick={() => { setActiveTab("floors"); setShowAddFloor(true); }}
                      className="p-3 rounded-lg border border-qa-border bg-qa-bg hover:bg-slate-100 transition text-left"
                    >
                      <Building2 className="w-4 h-4 text-qa-accent mb-1.5" />
                      <div className="text-xs font-bold text-qa-navy">New Factory Floor</div>
                      <div className="text-[10px] text-qa-muted">Add floor or assembly line</div>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: TEAM & USER MANAGEMENT */}
          {activeTab === "team" && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm">
                <div>
                  <h1 className="text-lg font-bold text-qa-navy tracking-tight">Team & Role Management</h1>
                  <p className="text-xs text-qa-muted mt-0.5">
                    Provision company personnel, assign factory floors, and manage access privileges.
                  </p>
                </div>
                <button
                  onClick={() => setShowInviteModal(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-qa-navy hover:bg-qa-blue text-white text-xs font-semibold shadow-sm transition self-start sm:self-auto"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Invite Member</span>
                </button>
              </div>

              <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-qa-muted absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Search personnel by name or email..."
                    className="w-full pl-9 pr-3 py-2 bg-qa-surface border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent"
                  />
                </div>
                <div className="w-full sm:w-56">
                  <select
                    value={roleFilter}
                    onChange={(e) => setRoleFilter(e.target.value)}
                    className="w-full py-2 px-3 bg-qa-surface border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent font-medium"
                  >
                    <option value="ALL">All Roles ({teamMembers.length})</option>
                    <option value="COMPANY_ADMIN">Company Admin</option>
                    <option value="QA_MANAGER">QA Manager</option>
                    <option value="QA_INSPECTOR">QA Inspector</option>
                    <option value="PRODUCTION_SUPERVISOR">Production Supervisor</option>
                    <option value="EMPLOYEE_REPORTER">Employee Reporter</option>
                    <option value="AUDITOR">Auditor</option>
                  </select>
                </div>
              </div>

              <div className="bg-qa-surface border border-qa-border rounded-xl shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-qa-border">
                    <thead className="bg-qa-bg">
                      <tr>
                        <th className="px-4 py-3 text-left text-[11px] font-bold text-qa-muted uppercase tracking-wider">User</th>
                        <th className="px-4 py-3 text-left text-[11px] font-bold text-qa-muted uppercase tracking-wider">Role</th>
                        <th className="px-4 py-3 text-left text-[11px] font-bold text-qa-muted uppercase tracking-wider">Assigned Floors</th>
                        <th className="px-4 py-3 text-left text-[11px] font-bold text-qa-muted uppercase tracking-wider">Status</th>
                        <th className="px-4 py-3 text-right text-[11px] font-bold text-qa-muted uppercase tracking-wider">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-qa-border text-xs">
                      {filteredMembers.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-8 text-center text-qa-muted">
                            No team members match the search criteria.
                          </td>
                        </tr>
                      ) : (
                        filteredMembers.map((member) => (
                          <tr key={member.id} className="hover:bg-slate-50 transition">
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2.5">
                                <div className="w-8 h-8 rounded-full bg-slate-200 text-qa-navy font-bold flex items-center justify-center text-xs shrink-0">
                                  {member.full_name?.slice(0, 2).toUpperCase() || "QA"}
                                </div>
                                <div>
                                  <div className="font-semibold text-qa-navy">{member.full_name}</div>
                                  <div className="text-[11px] text-qa-muted">{member.email}</div>
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              {getRoleBadge(member.role_id)}
                            </td>
                            <td className="px-4 py-3">
                              {member.assigned_floors?.length > 0 ? (
                                <div className="flex flex-wrap gap-1">
                                  {member.assigned_floors.map((fl) => (
                                    <span key={fl.id} className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-mono border border-slate-200">
                                      {fl.code}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-[11px] text-qa-muted italic">All Floors</span>
                              )}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold ${
                                member.membership_status === "active"
                                  ? "bg-emerald-50 text-qa-success border border-emerald-200"
                                  : "bg-amber-50 text-qa-warning border border-amber-200"
                              }`}>
                                <span className={`w-1 h-1 rounded-full mr-1.5 ${member.membership_status === "active" ? "bg-qa-success" : "bg-qa-warning"}`}></span>
                                {member.membership_status.toUpperCase()}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <button
                                onClick={() => openEditUser(member)}
                                className="px-2.5 py-1 text-xs font-semibold text-qa-accent hover:text-qa-navy hover:bg-slate-100 rounded transition"
                              >
                                Edit & Access
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: COMPANY PROFILE & WATERMARK BRANDING */}
          {activeTab === "company" && (
            <div className="space-y-6">
              <div className="bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm">
                <h1 className="text-lg font-bold text-qa-navy tracking-tight">Company Profile & QC Watermark</h1>
                <p className="text-xs text-qa-muted mt-0.5">
                  Configure corporate credentials, contact metadata, and automated non-repudiation photo watermarks.
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form onSubmit={handleSaveCompany} className="bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm space-y-4">
                  <h2 className="text-sm font-bold text-qa-navy border-b border-qa-border pb-2">
                    Company Information
                  </h2>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-qa-text mb-1">Company Code</label>
                      <input
                        type="text"
                        disabled
                        value={company?.code || ""}
                        className="w-full px-3 py-2 bg-slate-100 border border-qa-border rounded-lg text-xs font-mono text-qa-muted cursor-not-allowed"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-qa-text mb-1">Domain</label>
                      <input
                        type="text"
                        disabled
                        value={company?.domain || "nordiccraft.com"}
                        className="w-full px-3 py-2 bg-slate-100 border border-qa-border rounded-lg text-xs text-qa-muted cursor-not-allowed"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-qa-text mb-1">Company Display Name</label>
                    <input
                      type="text"
                      required
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-qa-text mb-1">Contact Phone</label>
                      <input
                        type="text"
                        value={companyPhone}
                        onChange={(e) => setCompanyPhone(e.target.value)}
                        className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent"
                        placeholder="+1-555-0100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-qa-text mb-1">Official QA Email</label>
                      <input
                        type="email"
                        value={companyEmail}
                        onChange={(e) => setCompanyEmail(e.target.value)}
                        className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent"
                        placeholder="qa@company.com"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-qa-text mb-1">Factory Location & Address</label>
                    <textarea
                      rows={2}
                      value={companyAddress}
                      onChange={(e) => setCompanyAddress(e.target.value)}
                      className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent"
                      placeholder="Street, Industrial Area, City, Postal Code"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-qa-text mb-1">
                      Inspection Photo Watermark Text
                    </label>
                    <input
                      type="text"
                      required
                      value={companyWatermark}
                      onChange={(e) => setCompanyWatermark(e.target.value)}
                      className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs font-mono text-qa-navy font-bold focus:outline-none focus:ring-1 focus:ring-qa-accent"
                      placeholder="COMPANY QA — INSPECTED & VERIFIED"
                    />
                    <p className="text-[10px] text-qa-muted mt-1">
                      Burned permanently into inspection photo evidence along with GPS and timestamp.
                    </p>
                  </div>

                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={savingCompany}
                      className="w-full py-2.5 rounded-lg bg-qa-navy hover:bg-qa-blue text-white text-xs font-bold transition shadow-sm flex items-center justify-center gap-2"
                    >
                      {savingCompany ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                      <span>{savingCompany ? "Saving Changes..." : "Save Company Profile"}</span>
                    </button>
                  </div>
                </form>

                <div className="bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm space-y-4">
                  <div className="flex items-center justify-between border-b border-qa-border pb-2">
                    <h2 className="text-sm font-bold text-qa-navy">Live Watermark Overlay Simulation</h2>
                    <span className="text-[10px] font-mono font-semibold bg-emerald-50 text-qa-success px-2 py-0.5 rounded border border-emerald-200">
                      Real-time Preview
                    </span>
                  </div>

                  <div className="relative w-full h-64 bg-slate-800 rounded-lg overflow-hidden border border-slate-700 flex flex-col justify-between p-4 shadow-inner">
                    <div
                      className="absolute inset-0 bg-cover bg-center opacity-40 mix-blend-overlay"
                      style={{
                        backgroundImage: `radial-gradient(circle at 50% 50%, #475569 0%, #1e293b 100%)`,
                      }}
                    />

                    <div className="relative z-10 border-2 border-dashed border-amber-400/80 bg-amber-400/10 rounded p-2 max-w-[200px]">
                      <span className="text-[10px] font-mono font-bold text-amber-300 block">
                        DEFECT AREA #04: SURFACE SCRATCH
                      </span>
                      <span className="text-[9px] font-mono text-slate-300">Tolerance: 0.5mm</span>
                    </div>

                    <div className="absolute inset-0 z-10 pointer-events-none flex items-center justify-center overflow-hidden">
                      <div className="transform -rotate-12 select-none text-center">
                        <div className="text-white/20 font-black tracking-widest text-lg sm:text-xl font-mono uppercase">
                          {companyWatermark || "QC WATERMARK OVERLAY"}
                        </div>
                        <div className="text-white/15 font-mono text-[11px] mt-1 tracking-wider">
                          2026-11-05 15:30:00 UTC • AUDIT VERIFIED • INLINE QC
                        </div>
                      </div>
                    </div>

                    <div className="relative z-10 bg-black/70 backdrop-blur-sm p-2 rounded text-[10px] font-mono text-slate-300 flex justify-between items-center border border-white/10">
                      <div>
                        <span className="text-emerald-400 font-bold block">INSPECTION ID: #QC-2026-8819</span>
                        <span>LINE: FINISHING LINE 1 • PIECE 03 OF 05</span>
                      </div>
                      <div className="text-right">
                        <span>LAT: 26.2389° N • LON: 73.0243° E</span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-qa-bg p-3 rounded-lg border border-qa-border text-[11px] text-qa-muted">
                    <strong>Storage & Evidence Security:</strong> Storage allocation is allocated at{" "}
                    <span className="font-semibold text-qa-navy">{company?.storage_allocation_mb || 10240} MB</span>. All uploaded inspection photos and defect evidence are hashed and stored with immutable append-only records.
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: FACTORY FLOORS & HIERARCHY */}
          {activeTab === "floors" && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm">
                <div>
                  <h1 className="text-lg font-bold text-qa-navy tracking-tight">Factory Floors & Hierarchy</h1>
                  <p className="text-xs text-qa-muted mt-0.5">
                    Structure production physical areas, lines, and departmental QC stations.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setShowAddDept(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-qa-bg hover:bg-slate-100 text-qa-navy border border-qa-border text-xs font-semibold transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Department</span>
                  </button>
                  <button
                    onClick={() => setShowAddFloor(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-qa-navy hover:bg-qa-blue text-white text-xs font-semibold shadow-sm transition"
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>Add Factory Floor</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {floors.map((fl) => (
                  <div key={fl.id} className="bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm hover:border-slate-300 transition">
                    <div className="flex items-start justify-between">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-lg bg-blue-50 text-qa-accent font-bold flex items-center justify-center text-xs font-mono border border-blue-200">
                          {fl.code}
                        </div>
                        <div>
                          <h3 className="font-bold text-sm text-qa-navy">{fl.name}</h3>
                          <div className="text-[11px] text-qa-muted">{fl.description || "Production & QC Floor"}</div>
                        </div>
                      </div>
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-qa-success border border-emerald-200">
                        {fl.status.toUpperCase()}
                      </span>
                    </div>

                    <div className="mt-4 pt-4 border-t border-qa-border">
                      <div className="flex items-center justify-between text-xs font-semibold text-qa-navy mb-2">
                        <span>Departments & Lines</span>
                        <span className="text-[11px] text-qa-muted font-normal">
                          {fl.departments?.length || fl.department_count || 0} active
                        </span>
                      </div>

                      <div className="space-y-1.5">
                        {fl.departments && fl.departments.length > 0 ? (
                          fl.departments.map((dept) => (
                            <div key={dept.id} className="flex items-center justify-between p-2 rounded bg-qa-bg border border-qa-border text-xs">
                              <span className="font-medium text-qa-navy">{dept.name}</span>
                              <span className="text-[10px] font-mono text-qa-muted bg-white px-1.5 py-0.5 rounded border border-qa-border">
                                {dept.code}
                              </span>
                            </div>
                          ))
                        ) : (
                          <div className="text-center py-3 bg-qa-bg rounded text-[11px] text-qa-muted italic">
                            No departments attached yet.
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-qa-border flex items-center justify-between text-[11px] text-qa-muted">
                      <span>Created {new Date(fl.created_at).toLocaleDateString()}</span>
                      <button
                        onClick={() => {
                          setTargetFloorId(fl.id);
                          setShowAddDept(true);
                        }}
                        className="text-qa-accent font-semibold hover:underline"
                      >
                        + Add Sub-Department
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </main>
      </div>

      {/* MODAL: INVITE MEMBER */}
      {showInviteModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-qa-surface rounded-xl border border-qa-border shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-qa-border pb-3">
              <h3 className="font-bold text-sm text-qa-navy flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-qa-accent" />
                <span>Invite Team Personnel</span>
              </h3>
              <button onClick={() => setShowInviteModal(false)} className="text-qa-muted hover:text-qa-navy">
                <X className="w-4 h-4" />
              </button>
            </div>

            {inviteError && (
              <div className="p-2.5 rounded bg-red-50 text-qa-danger text-xs border border-red-200">
                {inviteError}
              </div>
            )}

            <form onSubmit={handleInviteUser} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-qa-text mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={inviteFullName}
                  onChange={(e) => setInviteFullName(e.target.value)}
                  placeholder="e.g. Erik Lindqvist"
                  className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-qa-text mb-1">Corporate Email</label>
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="erik@nordiccraft.com"
                  className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-qa-text mb-1">Initial Temporary Password</label>
                <input
                  type="password"
                  required
                  value={invitePassword}
                  onChange={(e) => setInvitePassword(e.target.value)}
                  className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-qa-text mb-1">System Role</label>
                <select
                  value={inviteRoleId}
                  onChange={(e) => setInviteRoleId(e.target.value)}
                  className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent font-semibold"
                >
                  {availableRoles
                    .filter((r) => r.isAssignable)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-qa-text mb-1">Assign Factory Floors</label>
                <div className="space-y-1.5 max-h-32 overflow-y-auto p-2 bg-qa-bg rounded-lg border border-qa-border">
                  {floors.map((fl) => (
                    <label key={fl.id} className="flex items-center gap-2 text-xs text-qa-navy cursor-pointer">
                      <input
                        type="checkbox"
                        checked={inviteFloorIds.includes(fl.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setInviteFloorIds([...inviteFloorIds, fl.id]);
                          } else {
                            setInviteFloorIds(inviteFloorIds.filter((id) => id !== fl.id));
                          }
                        }}
                        className="rounded border-qa-border text-qa-accent focus:ring-qa-accent"
                      />
                      <span className="font-medium">{fl.name}</span>
                      <span className="text-[10px] font-mono text-qa-muted">({fl.code})</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowInviteModal(false)}
                  className="px-3 py-2 rounded-lg text-xs font-semibold text-qa-muted hover:text-qa-navy transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={invitingUser}
                  className="px-4 py-2 rounded-lg bg-qa-navy hover:bg-qa-blue text-white text-xs font-bold transition shadow-sm flex items-center gap-1.5"
                >
                  {invitingUser && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>{invitingUser ? "Provisioning..." : "Provision Member"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDIT USER */}
      {editingUser && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-qa-surface rounded-xl border border-qa-border shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-qa-border pb-3">
              <div>
                <h3 className="font-bold text-sm text-qa-navy">{editingUser.full_name}</h3>
                <span className="text-[11px] text-qa-muted">{editingUser.email}</span>
              </div>
              <button onClick={() => setEditingUser(null)} className="text-qa-muted hover:text-qa-navy">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveUser} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-qa-text mb-1">Assigned Role</label>
                <select
                  value={editRoleId}
                  onChange={(e) => setEditRoleId(e.target.value)}
                  className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent font-semibold"
                >
                  {availableRoles
                    .filter((r) => r.isAssignable)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-qa-text mb-1">Account Status</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as "active" | "suspended" | "disabled")}
                  className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent font-semibold"
                >
                  <option value="active">Active (Full Access)</option>
                  <option value="suspended">Suspended (Immediate Session Revocation)</option>
                  <option value="disabled">Disabled (Deactivated)</option>
                </select>
                <p className="text-[10px] text-qa-warning mt-1">
                  Suspending or disabling a user immediately revokes all active sessions across all devices.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-qa-text mb-1">Factory Floor Access</label>
                <div className="space-y-1.5 max-h-32 overflow-y-auto p-2 bg-qa-bg rounded-lg border border-qa-border">
                  {floors.map((fl) => (
                    <label key={fl.id} className="flex items-center gap-2 text-xs text-qa-navy cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editFloorIds.includes(fl.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setEditFloorIds([...editFloorIds, fl.id]);
                          } else {
                            setEditFloorIds(editFloorIds.filter((id) => id !== fl.id));
                          }
                        }}
                        className="rounded border-qa-border text-qa-accent focus:ring-qa-accent"
                      />
                      <span className="font-medium">{fl.name}</span>
                      <span className="text-[10px] font-mono text-qa-muted">({fl.code})</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="px-3 py-2 rounded-lg text-xs font-semibold text-qa-muted hover:text-qa-navy transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingUser}
                  className="px-4 py-2 rounded-lg bg-qa-navy hover:bg-qa-blue text-white text-xs font-bold transition shadow-sm flex items-center gap-1.5"
                >
                  {savingUser && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>{savingUser ? "Saving..." : "Save Member"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ADD FLOOR */}
      {showAddFloor && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-qa-surface rounded-xl border border-qa-border shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-qa-border pb-3">
              <h3 className="font-bold text-sm text-qa-navy flex items-center gap-2">
                <Building2 className="w-4 h-4 text-qa-accent" />
                <span>Create Factory Floor</span>
              </h3>
              <button onClick={() => setShowAddFloor(false)} className="text-qa-muted hover:text-qa-navy">
                <X className="w-4 h-4" />
              </button>
            </div>

            {floorError && (
              <div className="p-2.5 rounded bg-red-50 text-qa-danger text-xs border border-red-200">
                {floorError}
              </div>
            )}

            <form onSubmit={handleCreateFloor} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-qa-text mb-1">Floor Name</label>
                <input
                  type="text"
                  required
                  value={newFloorName}
                  onChange={(e) => setNewFloorName(e.target.value)}
                  placeholder="e.g. Joinery & Assembly Hall A"
                  className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-qa-text mb-1">Floor Code</label>
                <input
                  type="text"
                  required
                  value={newFloorCode}
                  onChange={(e) => setNewFloorCode(e.target.value)}
                  placeholder="e.g. FL-03"
                  className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs text-qa-text font-mono uppercase focus:outline-none focus:ring-1 focus:ring-qa-accent"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-qa-text mb-1">Description (Optional)</label>
                <textarea
                  rows={2}
                  value={newFloorDesc}
                  onChange={(e) => setNewFloorDesc(e.target.value)}
                  placeholder="Physical location or line details..."
                  className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddFloor(false)}
                  className="px-3 py-2 rounded-lg text-xs font-semibold text-qa-muted hover:text-qa-navy transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingFloor}
                  className="px-4 py-2 rounded-lg bg-qa-navy hover:bg-qa-blue text-white text-xs font-bold transition shadow-sm flex items-center gap-1.5"
                >
                  {addingFloor && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>{addingFloor ? "Creating..." : "Create Floor"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ADD DEPARTMENT */}
      {showAddDept && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-qa-surface rounded-xl border border-qa-border shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-qa-border pb-3">
              <h3 className="font-bold text-sm text-qa-navy flex items-center gap-2">
                <Layers className="w-4 h-4 text-qa-accent" />
                <span>Add Department or Line</span>
              </h3>
              <button onClick={() => setShowAddDept(false)} className="text-qa-muted hover:text-qa-navy">
                <X className="w-4 h-4" />
              </button>
            </div>

            {deptError && (
              <div className="p-2.5 rounded bg-red-50 text-qa-danger text-xs border border-red-200">
                {deptError}
              </div>
            )}

            <form onSubmit={handleCreateDepartment} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-qa-text mb-1">Parent Factory Floor</label>
                <select
                  value={targetFloorId}
                  onChange={(e) => setTargetFloorId(e.target.value)}
                  className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent font-semibold"
                >
                  {floors.map((fl) => (
                    <option key={fl.id} value={fl.id}>
                      {fl.name} ({fl.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-qa-text mb-1">Department Name</label>
                <input
                  type="text"
                  required
                  value={newDeptName}
                  onChange={(e) => setNewDeptName(e.target.value)}
                  placeholder="e.g. Lacquer Spray Booth"
                  className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-qa-text mb-1">Department Code</label>
                <input
                  type="text"
                  required
                  value={newDeptCode}
                  onChange={(e) => setNewDeptCode(e.target.value)}
                  placeholder="e.g. DEPT-SP01"
                  className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs text-qa-text font-mono uppercase focus:outline-none focus:ring-1 focus:ring-qa-accent"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-qa-text mb-1">Description (Optional)</label>
                <textarea
                  rows={2}
                  value={newDeptDesc}
                  onChange={(e) => setNewDeptDesc(e.target.value)}
                  placeholder="Quality check scope..."
                  className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddDept(false)}
                  className="px-3 py-2 rounded-lg text-xs font-semibold text-qa-muted hover:text-qa-navy transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingDept}
                  className="px-4 py-2 rounded-lg bg-qa-navy hover:bg-qa-blue text-white text-xs font-bold transition shadow-sm flex items-center gap-1.5"
                >
                  {addingDept && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>{addingDept ? "Creating..." : "Create Department"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
