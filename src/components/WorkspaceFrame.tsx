"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { canOpenWorkspace } from "@/lib/auth/workspace-access";
import { ownLogo } from "@/components/CompanyLogo";
import { NoticeBell } from "@/components/NoticeBell";
import { QuickOpen } from "@/components/QuickOpen";
import {
  LayoutDashboard, ClipboardCheck, ClipboardList, ScanLine, RotateCcw,
  Truck, MessageSquareWarning, ShieldCheck, SlidersHorizontal, BadgeCheck, BarChart3,
  Package, Rocket, Users, Building2, Factory, Menu, X, LogOut,
  Contact, Hammer, Ruler, ScrollText, ChevronDown, Search, Activity, FlaskConical, LineChart, ListChecks, Settings,
} from "lucide-react";

type Profile = { fullName: string; email: string; tenantName: string | null; tenantId: string | null; roleId: string };
type Tenant = { tenant_id: string; tenant_name: string; logo_url?: string | null };
type Entry = { label: string; href: string; icon: typeof LayoutDashboard };
// Checks are listed in the order a piece meets them on the factory floor.
const groups: { title: string; items: Entry[] }[] = [
  { title: "Work", items: [
    { label: "Home", href: "/", icon: LayoutDashboard },
    { label: "My work", href: "/operations", icon: Activity },
  ] },
  { title: "Production", items: [
    { label: "Orders", href: "/orders", icon: ClipboardList },
    { label: "Daily production", href: "/production", icon: Hammer },
    { label: "Customers", href: "/customers", icon: Contact },
    { label: "Products and drawings", href: "/products", icon: Package },
    { label: "Manufacturing QC", href: "/manufacturing", icon: Factory },
  ] },
  { title: "Inspections", items: [
    { label: "Inline QC", href: "/qc/inline", icon: ClipboardCheck },
    { label: "Midline QC", href: "/workspace/midline_qc", icon: ScanLine },
    { label: "Final QC and dispatch", href: "/workspace/final_qc", icon: Truck },
    { label: "Rework", href: "/workspace/rework", icon: RotateCcw },
    { label: "Test results", href: "/qc/tests", icon: FlaskConical },
  ] },
  { title: "Improve", items: [
    { label: "Complaints", href: "/complaints", icon: MessageSquareWarning },
    { label: "CAPA and analytics", href: "/quality", icon: LineChart },
    { label: "Reports", href: "/workspace/reports", icon: BarChart3 },
    { label: "ISO 9001", href: "/iso", icon: BadgeCheck },
  ] },
  { title: "Setup", items: [
    { label: "Photo and test setup", href: "/qc/config", icon: SlidersHorizontal },
    { label: "Checklists", href: "/qc/checklists", icon: ListChecks },
    { label: "Measuring tools", href: "/qc/tools", icon: Ruler },
    { label: "Factory floors", href: "/floors", icon: Building2 },
    { label: "Team and roles", href: "/team", icon: Users },
    { label: "Company", href: "/settings/company", icon: Settings },
    { label: "Companies", href: "/companies", icon: Building2 },
    { label: "Activity log", href: "/settings/activity", icon: ScrollText },
    { label: "Security", href: "/settings/security", icon: ShieldCheck },
    { label: "Launch Center", href: "/workspace/launch", icon: Rocket },
  ] },
];

export function WorkspaceFrame({ children, profile, tenants = [], onSwitch, switching = false, onLogout, ownPasswordNeeded }: {
  children: ReactNode; profile?: Profile | null; tenants?: Tenant[];
  onSwitch?: (id: string) => void; switching?: boolean; onLogout?: () => void; ownPasswordNeeded?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [remoteProfile, setRemoteProfile] = useState<Profile | null>(null);
  const [remoteTenants, setRemoteTenants] = useState<Tenant[]>([]);
  const [remoteSwitching, setRemoteSwitching] = useState(false);
  const [switchError, setSwitchError] = useState("");
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [givenPassword, setGivenPassword] = useState(false);
  const [open, setOpen] = useState(false);
  const [navSearch, setNavSearch] = useState("");
  const [brokenLogo, setBrokenLogo] = useState("");

  useEffect(() => {
    if (profile !== undefined) return;
    fetch("/api/auth/me").then(r => r.ok ? r.json() : null)
      .then(data => {
        setRemoteProfile(data?.user || null);
        setRemoteTenants(data?.availableTenants || []);
        setGivenPassword(!!data?.givenPassword);
      }).catch(() => {}).finally(() => setProfileLoaded(true));
  }, [profile]);

  useEffect(() => {
    setOpen(false);
    setNavSearch("");
  }, [pathname]);

  const user = profile === undefined ? remoteProfile : profile;
  const availableTenants = profile === undefined ? remoteTenants : tenants;

  const logo = ownLogo(availableTenants.find(t => t.tenant_id === user?.tenantId)?.logo_url);

  // Record pages (/complaints/<id>, /quality/<id>) belong to their list in the navigation.
  const recordParent = pathname.match(/^\/(?:complaints|quality)(?=\/)/)?.[0];
  const inspecting = pathname.startsWith("/qc/inspection/");
  const activePath = recordParent || pathname;
  const current = groups.flatMap(g => g.items).find(item => item.href === activePath);
  const navWords = navSearch.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const visibleGroups = groups.map(group => ({
    ...group,
    items: group.items.filter(item =>
      canOpenWorkspace(item.href, user?.roleId || "") &&
      navWords.every(word => (group.title + " " + item.label).toLowerCase().includes(word))
    ),
  })).filter(group => group.items.length > 0);

  const mobileItems = [
    { label: "Home", href: "/", icon: LayoutDashboard },
    { label: "My Work", href: "/operations", icon: Activity },
    { label: "Inspect", href: "/qc/inline", icon: ClipboardCheck },
    { label: "Issues", href: "/complaints", icon: MessageSquareWarning },
  ].filter(item => canOpenWorkspace(item.href, user?.roleId || ""));

  async function logout() {
    if (onLogout) { onLogout(); return; }
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  async function switchCompany(id: string) {
    if (onSwitch) { onSwitch(id); return; }
    setRemoteSwitching(true);
    setSwitchError("");
    try {
      const response = await fetch("/api/auth/switch-tenant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetTenantId: id }),
      });
      if (!response.ok) throw new Error("Could not switch company.");
      window.location.reload();
    } catch {
      setSwitchError("Could not switch company. Please try again.");
    } finally {
      setRemoteSwitching(false);
    }
  }

  const companyPicker = (className: string) => availableTenants.length > 1 && <select aria-label="Switch company" value={user?.tenantId || ""}
    disabled={switching || remoteSwitching} onChange={e => { setOpen(false); void switchCompany(e.target.value); }} className={className}>
    {availableTenants.map(t => <option key={t.tenant_id} value={t.tenant_id}>{t.tenant_name}</option>)}
  </select>;

  return (
    <div className="workspace">
    <header className="workspace-header">
      <div className="workspace-brand">
        <button className="workspace-menu-button" aria-label={open ? "Close navigation" : "Open navigation"}
          aria-expanded={open} aria-controls="workspace-navigation" onClick={() => setOpen(!open)}>
          {open ? <X size={21}/> : <Menu size={21}/>}
        </button>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <Link href="/" className="brand-link">{logo && logo !== brokenLogo ? <img className="brand-logo" onError={() => setBrokenLogo(logo)} src={logo} alt={user?.tenantName || "Company logo"}/> : <span className="brand-mark"><ShieldCheck size={22}/></span>}
          <span><strong>Quality Workspace</strong><small>Operations platform</small></span></Link>
      </div>
      {user && <div className="workspace-quick"><QuickOpen role={user.roleId} pages={groups.flatMap(g => g.items.map(i => ({ label: i.label, href: i.href, group: g.title })))}/></div>}
      <div className="workspace-account">
        {user && <NoticeBell/>}
        {companyPicker("tenant-select")}
        <span className="account-avatar" aria-hidden="true">{(user?.fullName || "QA").split(" ").map(s => s[0]).slice(0, 2).join("").toUpperCase()}</span>
        <span className="account-name"><strong>{user?.fullName || "Workspace"}</strong><small>{user?.roleId?.replaceAll("_", " ").toLowerCase() || "Quality team"}</small></span>
        <button className="logout-button" onClick={logout} title="Sign out" aria-label="Sign out"><LogOut size={18}/></button>
      </div>
    </header>

      {open && <button className="workspace-scrim" aria-label="Close navigation" onClick={() => setOpen(false)} />}

      <div className="workspace-body">
        <aside id="workspace-navigation" className={`workspace-sidebar ${open ? "is-open" : ""}`}>
          <div className="sidebar-company">
            <Building2 size={16} />
            <span>
              <small>Company</small>
              <strong>{user?.tenantName || "Company workspace"}</strong>
            </span>
          </div>
          {/* The top bar has no room for the name on phones, so it is shown here. */}
          {user && <div className="sidebar-user"><strong>{user.fullName}</strong><small>{user.roleId.replaceAll("_", " ").toLowerCase()}</small></div>}
          {companyPicker("sidebar-tenant")}
          <nav aria-label="Main navigation">
            <label className="nav-search">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                placeholder="Find a page"
                aria-label="Find a page"
                value={navSearch}
                onChange={e => setNavSearch(e.target.value)}
              />
            </label>
            {navSearch && !visibleGroups.length && <p className="nav-empty">No pages found.</p>}
            {visibleGroups.map(group => (
              <div className="nav-group" data-group={group.title} key={group.title}>
                <p>{group.title}</p>
                {group.items.map(item => {
                  const Icon = item.icon;
                  const active = activePath === item.href;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setOpen(false)}
                      aria-current={active ? "page" : undefined}
                      className={active ? "nav-link active" : "nav-link"}
                    >
                      <Icon size={16} strokeWidth={1.85} />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            ))}
          </nav>
        </aside>

        <div className="workspace-content">
          {switchError && <p role="alert" className="mb-3 border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{switchError}</p>}
          {(givenPassword || ownPasswordNeeded) && pathname !== "/settings/security" && <p className="alert is-warn mb-3">You still use the password your administrator gave you. It signs your decisions, so <Link className="link" href="/settings/security">choose your own</Link>.</p>}
          <div className="workspace-location">
            <Link href="/">Workspace</Link>
            <ChevronDown size={12} className="location-separator" />
            {recordParent
              ? <><Link href={recordParent}>{current?.label || "Quality"}</Link><ChevronDown size={12} className="location-separator" /><span>Record</span></>
              : <span>{inspecting ? "Inspection" : pathname.startsWith("/scan/") ? "Scanned lot" : current?.label || "Home"}</span>}
          </div>
          {profile === undefined && !profileLoaded ? (
            <p role="status" className="text-sm text-qa-muted">Loading workspace…</p>
          ) : !user ? (
            <p role="alert" className="text-sm">Your session could not be loaded. <Link href="/login" className="text-blue-700 underline">Sign in</Link></p>
          ) : !canOpenWorkspace(pathname, user.roleId) ? (
            <section className="border bg-white p-5">
              <h1 className="text-lg font-semibold">Access unavailable</h1>
              <p className="mt-1 text-sm text-qa-muted">Your current role does not have access to this module. Contact your administrator if you need access.</p>
              <Link href="/" className="mt-4 inline-block text-sm font-semibold text-blue-700 underline">Return to dashboard</Link>
            </section>
          ) : children}
        </div>
      </div>

      <nav className="mobile-shortcuts" aria-label="Quick navigation">
        {mobileItems.map(({ label, href, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={pathname === href ? "page" : undefined}
            className={pathname === href ? "selected" : ""}
          >
            <Icon size={19} />
            <span>{label}</span>
          </Link>
        ))}
        <button onClick={() => setOpen(!open)} aria-expanded={open}>
          <Menu size={19} />
          <span>More</span>
        </button>
      </nav>
    </div>
  );
}
