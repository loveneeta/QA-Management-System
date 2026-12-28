import { hasPermission } from "./roles";

export function canOpenWorkspace(path: string, role: string) {
  if (!role) return false;
  const can = (p: string) => hasPermission(role, p);
  const qc = can("qc:read_all") || can("qc:read_assigned") || can("reports:view_all");
  const quality = ["QA_MANAGER", "COMPANY_ADMIN", "QA_INSPECTOR", "PRODUCTION_SUPERVISOR", "PRODUCTION_STAFF", "EMPLOYEE_REPORTER", "AUDITOR"].includes(role);
  if (path === "/") return true;
  if (path === "/settings/security") return true;
  if (path === "/iso") return can("iso:read") || can("training:read_own");
  if (path === "/orders") return can("orders:read");
  if (path === "/production" || path.startsWith("/scan/")) return can("orders:read");
  if (path === "/qc/tools") return can("qc:read_all") || can("qc:read_assigned") || can("tools:manage");
  if (path === "/companies") return can("platform:manage_tenants");
  if (path === "/customers") return can("customers:read");
  if (path === "/settings/activity") return can("audit:read_tenant");
  if (path === "/manufacturing") return can("orders:read") || can("qc:read_all");
  if (path === "/operations") return qc || can("reports:view_all") || can("reports:read_all") || can("complaint:read_own");
  if (path === "/products") return can("products:read");
  if (path === "/qc/config" || path === "/qc/checklists") return can("qc:manage_templates");
  // Production staff may open a CAPA they have a task in, but not the analysis pages.
  if (path === "/quality" && role === "PRODUCTION_STAFF") return false;
  if (/^\/(complaints|quality)(\/|$)/.test(path)) return quality;
  if (path === "/workspace/rework") return can("rework:manage") || can("rework:recommend") || can("rework:update_assigned") || qc;
  if (path === "/workspace/reports") return can("reports:view_all") || can("reports:read_all");
  if (path === "/workspace/launch") return can("company:manage_settings") || can("qc:manage_templates");
  if (path.startsWith("/qc/") || path.startsWith("/workspace/")) return qc;
  if (path === "/team") return can("company:manage_users");
  if (path === "/settings/company") return can("company:view_all") || can("company:manage_settings") || qc;
  if (path === "/floors") return can("company:manage_floors") || qc;
  return false;
}
