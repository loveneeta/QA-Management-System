"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { canOpenWorkspace } from "@/lib/auth/workspace-access";
import {
  LayoutDashboard, ClipboardCheck, ClipboardList, ScanLine, RotateCcw,
  Truck, MessageSquareWarning, ShieldCheck, SlidersHorizontal, BarChart3,
  Package, Boxes, Rocket, Users, Building2, Factory, Menu, X, LogOut, ChevronDown, Search,
} from "lucide-react";

type Profile = { fullName: string; email: string; tenantName: string | null; tenantId: string | null; roleId: string };
type Tenant = { tenant_id: string; tenant_name: string };
type Entry = { label: string; href: string; icon: typeof LayoutDashboard; manager?: boolean };
const groups: { title: string; items: Entry[] }[] = [
  { title: "Workspace", items: [
    { label: "Overview", href: "/", icon: LayoutDashboard },
    { label: "Production orders", href: "/orders", icon: ClipboardList },
    { label: "Manufacturing QC", href: "/manufacturing", icon: Factory },
    { label: "Products", href: "/products", icon: Package },
  ] },
  { title: "Quality", items: [
    { label: "My work & traceability", href: "/operations", icon: ClipboardList },
    { label: "Inline inspection", href: "/qc/inline", icon: ClipboardCheck },
    { label: "Midline inspection", href: "/workspace/midline_qc", icon: ScanLine },
    { label: "Rework", href: "/workspace/rework", icon: RotateCcw },
    { label: "Final QC & dispatch", href: "/workspace/final_qc", icon: Truck },
    { label: "Test results", href: "/qc/tests", icon: ClipboardList },
    { label: "Complaints", href: "/complaints", icon: MessageSquareWarning },
    { label: "CAPA & analytics", href: "/quality", icon: BarChart3 },
    { label: "Photo & test setup", href: "/qc/config", icon: SlidersHorizontal, manager: true },
    { label: "Reports", href: "/workspace/reports", icon: BarChart3 },
  ] },
  { title: "Administration", items: [
    { label: "Production launch", href: "/workspace/launch", icon: Rocket },
    { label: "Team", href: "/team", icon: Users },
    { label: "Company settings", href: "/settings/company", icon: Building2 },
    { label: "Factory floors", href: "/floors", icon: Factory },
    { label: "Security", href: "/settings/security", icon: ShieldCheck },
  ] },
];

export function WorkspaceFrame({ children, profile, tenants = [], onSwitch, switching = false, onLogout }: {
  children: ReactNode; profile?: Profile | null; tenants?: Tenant[];
  onSwitch?: (id: string) => void; switching?: boolean; onLogout?: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [remoteProfile, setRemoteProfile] = useState<Profile | null>(null);
  const [remoteTenants, setRemoteTenants] = useState<Tenant[]>([]);
  const [remoteSwitching, setRemoteSwitching] = useState(false);
  const [switchError, setSwitchError] = useState("");
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [navSearch, setNavSearch] = useState("");
  useEffect(() => {
    if (profile !== undefined) return;
    fetch("/api/auth/me").then(r => r.ok ? r.json() : null)
      .then(data => {
        setRemoteProfile(data?.user || null);
        setRemoteTenants(data?.availableTenants || []);
      }).catch(() => {}).finally(() => setProfileLoaded(true));
  }, [profile]);
  useEffect(() => { setOpen(false); setNavSearch(""); }, [pathname]);
  const user = profile === undefined ? remoteProfile : profile;
  const availableTenants = profile === undefined ? remoteTenants : tenants;
  const current = groups.flatMap(g => g.items).find(item => item.href === pathname);
  const qualityLinks=groups[1].items.filter(item=>canOpenWorkspace(item.href,user?.roleId||""));
  const navWords = navSearch.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const visibleGroups = groups.map(group => ({...group, items: group.items.filter(item =>
    canOpenWorkspace(item.href, user?.roleId || "") &&
    navWords.every(word => (group.title + " " + item.label).toLowerCase().includes(word))
  )})).filter(group => group.items.length > 0);
  const inQuality=pathname.startsWith("/qc/")||pathname.startsWith("/quality")||pathname.startsWith("/operations")||pathname.startsWith("/complaints")||
    pathname.startsWith("/workspace/midline_qc")||pathname.startsWith("/workspace/final_qc")||pathname.startsWith("/workspace/rework");
  const mobileItems = [
    { label: "Home", href: "/", icon: LayoutDashboard },
    { label: "Inspect", href: "/qc/inline", icon: ClipboardCheck },
    { label: "Issues", href: "/complaints", icon: MessageSquareWarning },
    { label: "Orders", href: "/orders", icon: ClipboardList },
  ].filter(item => canOpenWorkspace(item.href, user?.roleId || ""));
  async function logout() {
    if (onLogout) { onLogout(); return; }
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login"); router.refresh();
  }
  async function switchCompany(id: string) {
    if (onSwitch) { onSwitch(id); return; }
    setRemoteSwitching(true); setSwitchError("");
    try {
      const response = await fetch("/api/auth/switch-tenant", { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ targetTenantId: id }) });
      if (!response.ok) throw new Error("Could not switch company.");
      window.location.reload();
    } catch { setSwitchError("Could not switch company. Please try again."); }
    finally { setRemoteSwitching(false); }
  }
  return <div className="workspace">
    <header className="workspace-header">
      <div className="workspace-brand">
        <button className="workspace-menu-button" aria-label={open ? "Close navigation" : "Open navigation"}
          aria-expanded={open} aria-controls="workspace-navigation" onClick={() => setOpen(!open)}>
          {open ? <X size={21}/> : <Menu size={21}/>}
        </button>
        <Link href="/" className="brand-link"><span className="brand-mark"><ShieldCheck size={22}/></span>
          <span><strong>Quality Workspace</strong><small>Operations platform</small></span></Link>
      </div>
      <div className="workspace-account">
        {availableTenants.length > 1 && <select aria-label="Switch company" value={user?.tenantId || ""}
          disabled={switching || remoteSwitching} onChange={e => void switchCompany(e.target.value)} className="tenant-select">
          {availableTenants.map(t => <option key={t.tenant_id} value={t.tenant_id}>{t.tenant_name}</option>)}
        </select>}
        <span className="account-avatar" aria-hidden="true">{(user?.fullName || "QA").split(" ").map(s => s[0]).slice(0, 2).join("").toUpperCase()}</span>
        <span className="account-name"><strong>{user?.fullName || "Workspace"}</strong><small>{user?.roleId?.replaceAll("_", " ").toLowerCase() || "Quality team"}</small></span>
        <button className="logout-button" onClick={logout} title="Sign out" aria-label="Sign out"><LogOut size={18}/></button>
      </div>
    </header>
    {open && <button className="workspace-scrim" aria-label="Close navigation" onClick={() => setOpen(false)}/>}
    <div className="workspace-body">
      <aside id="workspace-navigation" className={`workspace-sidebar ${open ? "is-open" : ""}`}>
        <div className="sidebar-company"><Building2 size={18}/><span><small>Current company</small><strong>{user?.tenantName || "Company workspace"}</strong></span></div>
        <nav aria-label="Main navigation">
          <label className="nav-search"><Search size={17} aria-hidden="true"/>
            <input type="search" placeholder="Find a page" aria-label="Find a workspace page"
              value={navSearch} onChange={e => setNavSearch(e.target.value)}/>
          </label>
          {navSearch && !visibleGroups.length && <p className="nav-empty">No pages found.</p>}
          {visibleGroups.map(group => <div className="nav-group" data-group={group.title} key={group.title}><p>{group.title}</p>
            {group.items.map(item => {
              const Icon = item.icon;
              return <Link key={item.href} href={item.href} onClick={() => setOpen(false)}
                aria-current={pathname === item.href ? "page" : undefined}
                className={pathname === item.href ? "nav-link active" : "nav-link"}>
                <Icon size={18} strokeWidth={1.8}/><span>{item.label}</span></Link>;
            })}
          </div>)}
        </nav>
      </aside>
      <div className="workspace-content">
        {switchError && <p role="alert" className="mb-3 text-red-700">{switchError}</p>}
        <div className="workspace-location"><Link href="/">Workspace</Link><ChevronDown size={13} className="location-separator"/><span>{current?.label || "Overview"}</span></div>
        {inQuality&&qualityLinks.length>0&&<nav className="mobile-workflow-links" aria-label="Quality navigation">
          <label>Quality workspace
            <select value={qualityLinks.some(item => item.href === pathname) ? pathname : ""}
              onChange={e => { if (e.target.value) router.push(e.target.value); }}>
              {!qualityLinks.some(item => item.href === pathname) && <option value="">Choose a quality page</option>}
              {qualityLinks.map(({href,label})=><option key={href} value={href}>{label}</option>)}
            </select>
          </label>
        </nav>}
        {profile === undefined && !profileLoaded ? <p role="status">Loading workspace…</p>
          : !user ? <p role="alert">Your session could not be loaded. <Link href="/login">Sign in</Link></p>
          : !canOpenWorkspace(pathname, user.roleId) ? <section className="rounded-xl border bg-white p-5">
              <h1 className="text-xl font-semibold">Access unavailable</h1>
              <p className="mt-2 text-sm">Your current role does not have access to this workspace. Contact your administrator if you need access.</p>
              <Link href="/" className="mt-4 inline-block text-teal-700 underline">Return to overview</Link>
            </section> : children}
      </div>
    </div>
    <nav className="mobile-shortcuts" aria-label="Quick navigation">
      {mobileItems.map(({label,href,icon:Icon}) => <Link key={href} href={href}
        aria-current={pathname===href ? "page" : undefined} className={pathname===href ? "selected" : ""}>
        <Icon size={20}/><span>{label}</span></Link>)}
      <button onClick={()=>setOpen(!open)} aria-expanded={open}><Menu size={20}/><span>More</span></button>
    </nav>
  </div>;
}
