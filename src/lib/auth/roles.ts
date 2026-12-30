export type RoleId =
  | "PLATFORM_SUPER_ADMIN"
  | "COMPANY_ADMIN"
  | "QA_MANAGER"
  | "QA_INSPECTOR"
  | "PRODUCTION_SUPERVISOR"
  | "PRODUCTION_STAFF"
  | "EMPLOYEE_REPORTER"
  | "AUDITOR"
  | "INTEGRATION_SERVICE";

export interface RoleDefinition {
  id: RoleId;
  name: string;
  description: string;
  permissions: string[];
}

export const ROLE_DEFINITIONS: Record<RoleId, RoleDefinition> = {
  PLATFORM_SUPER_ADMIN: {
    id: "PLATFORM_SUPER_ADMIN",
    name: "Platform Super Admin",
    description: "Platform operations, tenant provisioning, and system logs. No routine access to tenant QC evidence.",
    permissions: [
      "platform:manage_tenants",
      "platform:view_system_logs",
      "platform:provision_admin",
    ],
  },
  COMPANY_ADMIN: {
    id: "COMPANY_ADMIN",
    name: "Company Admin",
    description: "Tenant administrator managing tenant users, memberships, floor hierarchy, products, orders, and settings.",
    permissions: [
      "iso:read",
      "iso:manage",
      "training:read_own",
      "company:manage_users",
      "company:manage_settings",
      "company:view_all",
      "company:manage_floors",
      "company:manage_departments",
      "products:manage",
      "products:read",
      "orders:manage",
      "orders:end",
      "production:log",
      "tools:manage",
      "buyer:manage",
      "orders:read",
      "customers:manage",
      "customers:read",
      "cad:manage",
      "cad:read",
      "audit:read_tenant",
      "evidence:capture",
      "rework:manage",
      "rework:update_assigned",
      "rework:recommend",
      "rejection:manage",
      "rejection:disposition",
      "qc:manage_sampling",
      "qc:manage_polishing",
      "dispatch:clear",
      "dispatch:ship",
      "dispatch:read",
      "reports:view_all",
      "reports:export",
    ],
  },
  QA_MANAGER: {
    id: "QA_MANAGER",
    name: "QA Manager",
    description: "Manages QC templates, reviews inspections, oversees rework/rejections, analytics, and CAPA.",
    permissions: [
      "iso:read",
      "iso:manage",
      "training:read_own",
      "qc:create",
      "qc:read_all",
      "qc:update_all",
      "qc:approve",
      "qc:manage_templates",
      "products:manage",
      "products:read",
      "orders:read",
      "production:log",
      "tools:manage",
      "buyer:manage",
      "customers:read",
      "cad:manage",
      "cad:read",
      "rework:manage",
      "rework:update_assigned",
      "rework:recommend",
      "rejection:manage",
      "rejection:disposition",
      "qc:manage_sampling",
      "qc:manage_polishing",
      "dispatch:clear",
      "dispatch:ship",
      "dispatch:read",
      "reports:view_all",
      "reports:export",
      "audit:read_tenant",
      "evidence:capture",
    ],
  },
  QA_INSPECTOR: {
    id: "QA_INSPECTOR",
    name: "QA Inspector",
    description: "Performs assigned inspections, tests, live camera evidence capture, recommends rework/rejection.",
    permissions: [
      "training:read_own",
      "qc:create_assigned",
      "qc:read_assigned",
      "qc:update_assigned",
      "products:read",
      "orders:read",
      "cad:read",
      "evidence:capture",
      "rework:recommend",
      "rejection:recommend",
      "dispatch:read",
    ],
  },
  PRODUCTION_SUPERVISOR: {
    id: "PRODUCTION_SUPERVISOR",
    name: "Production Supervisor",
    description: "Views assigned floor/line QC results, responds to rework orders, updates rework status.",
    permissions: [
      "training:read_own",
      "qc:read_assigned",
      "rework:update_assigned",
      "production:view_clearance",
      "products:read",
      "orders:manage",
      "production:log",
      "orders:read",
      "customers:read",
      "cad:read",
      "dispatch:ship",
      "dispatch:read",
    ],
  },
  PRODUCTION_STAFF: {
    id: "PRODUCTION_STAFF",
    name: "Production Staff",
    description: "Does the repairs assigned to them, photographs the finished work, and reports problems. Sees nothing else.",
    permissions: ["rework:update_assigned", "complaint:create", "complaint:read_own", "training:read_own"],
  },
  EMPLOYEE_REPORTER: {
    id: "EMPLOYEE_REPORTER",
    name: "Employee Reporter",
    description: "Submits floor complaints and quality issues; views own reported statuses.",
    permissions: [
      "training:read_own",
      "complaint:create",
      "complaint:read_own",
    ],
  },
  AUDITOR: {
    id: "AUDITOR",
    name: "Auditor / Read Only",
    description: "Read-only access to approved inspections, reports, and append-only audit trail.",
    permissions: [
      "iso:read",
      "training:read_own",
      "audit:read_tenant",
      "reports:read_all",
      "qc:read_all",
      "products:read",
      "orders:read",
      "customers:read",
      "cad:read",
      "dispatch:read",
    ],
  },
  INTEGRATION_SERVICE: {
    id: "INTEGRATION_SERVICE",
    name: "Integration Service",
    description: "Explicit tenant and endpoint scope for verified external webhook and sync integrations.",
    permissions: [
      "integration:sync",
      "integration:read_orders",
      "products:read",
      "orders:read",
      "orders:manage",
      "dispatch:read",
    ],
  },
};

/** Roles that belong to software or the platform, never to a person on the team. */
export const NOT_FOR_PEOPLE: string[] = ["INTEGRATION_SERVICE"];

export function hasPermission(roleId: string, requiredPermission: string): boolean {
  const role = ROLE_DEFINITIONS[roleId as RoleId];
  if (!role) return false;
  return role.permissions.includes(requiredPermission);
}
