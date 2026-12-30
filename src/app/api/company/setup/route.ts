import { NextRequest } from "next/server";
import { handle } from "@/lib/api/handler";
import { smtpConfig } from "@/lib/alerts/smtp";

export const dynamic = "force-dynamic";
export type SetupStep = { id: string; title: string; detail: string; done: boolean; href?: string; who: "admin" | "manager" };

/** What a company still needs before its staff can work without gaps. Everything is counted now, nothing is stored. */
export const GET = (req: NextRequest) => handle(req, ["company:manage_settings", "qc:manage_templates"], async (c, me) => {
  const n = (await c.query(`SELECT
    (SELECT count(*) FROM factory_floors WHERE tenant_id=$1 AND status='active')::int floors,
    (SELECT count(*) FROM factory_departments WHERE tenant_id=$1 AND status='active')::int departments,
    (SELECT count(*) FROM customers WHERE tenant_id=$1)::int customers,
    (SELECT logo_url IS NOT NULL FROM companies WHERE id=$1) logo,
    (SELECT count(*) FROM products WHERE tenant_id=$1 AND status='active')::int products,
    (SELECT count(*) FROM products p WHERE p.tenant_id=$1 AND p.status='active' AND NOT (p.length_mm IS NOT NULL AND p.width_mm IS NOT NULL AND p.height_mm IS NOT NULL))::int unsized,
    (SELECT count(*) FROM products p WHERE p.tenant_id=$1 AND p.status='active' AND NOT EXISTS (SELECT 1 FROM product_drawings d WHERE d.tenant_id=$1 AND d.product_id=p.id))::int undrawn`, [me.tenantId])).rows[0];
  const roles = (await c.query(`SELECT m.role_id,count(*)::int people,count(*) FILTER (WHERE m.role_id='PRODUCTION_SUPERVISOR' AND NOT EXISTS (SELECT 1 FROM user_floor_assignments a WHERE a.tenant_id=$1 AND a.user_id=m.user_id))::int unplaced
    FROM tenant_memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=$1 AND m.status='active' AND u.status='active' GROUP BY 1`, [me.tenantId])).rows as { role_id: string; people: number; unplaced: number }[];
  // A category counts as covered when inline, midline and final all have an approved list. Only categories in use matter.
  const lists = (await c.query(`SELECT count(*)::int used,count(*) FILTER (WHERE covered)::int covered FROM (SELECT p.category_id,(SELECT count(DISTINCT v.stage) FROM qc_checklist_versions v WHERE v.tenant_id=$1 AND v.category_id=p.category_id AND v.product_id IS NULL AND v.stage IN ('inline','midline','final'))=3 covered
    FROM products p WHERE p.tenant_id=$1 AND p.status='active' AND p.category_id IS NOT NULL GROUP BY 1) x`, [me.tenantId])).rows[0];
  const people = (role: string) => roles.find((r) => r.role_id === role)?.people || 0, unplaced = roles.find((r) => r.role_id === "PRODUCTION_SUPERVISOR")?.unplaced || 0;
  const missing = [["QA_MANAGER", "a QA manager to sign inspections"], ["QA_INSPECTOR", "an inspector"], ["PRODUCTION_SUPERVISOR", "a supervisor for repairs"]].filter(([r]) => !people(r)).map(([, text]) => text);
  const steps: SetupStep[] = [
    { id: "logo", who: "admin", title: "Company logo", href: "/settings/company", done: !!n.logo, detail: n.logo ? "Added" : "It appears on every report" },
    { id: "floors", who: "admin", title: "Factory floors", href: "/floors", done: n.floors > 0 && n.departments > 0, detail: n.floors ? `${n.floors} floors, ${n.departments} departments` : "Supervisors see work by floor, and complaints go to a department" },
    { id: "people", who: "admin", title: "Your team", href: "/team", done: !missing.length && !unplaced, detail: missing.length ? `Still needed: ${missing.join(", ")}` : unplaced ? `${unplaced} ${unplaced === 1 ? "supervisor has" : "supervisors have"} no floor, so they see no inspections` : "Manager, inspector and supervisor are there" },
    { id: "customers", who: "admin", title: "Customers", href: "/customers", done: n.customers > 0, detail: n.customers ? `${n.customers} added` : "Orders need a customer" },
    { id: "products", who: "admin", title: "Products with sizes", href: "/products", done: n.products > 0 && !n.unsized, detail: !n.products ? "Add them one by one or import a file" : n.unsized ? `${n.unsized} of ${n.products} have no full size, so inspectors cannot check it` : `${n.products} ready` },
    { id: "drawings", who: "admin", title: "Drawings", href: "/products", done: n.products > 0 && !n.undrawn, detail: !n.products ? "Add products first" : n.undrawn ? `${n.undrawn} of ${n.products} products have none` : "Every product has one" },
    { id: "checklists", who: "manager", title: "Approved checklists", href: "/qc/checklists", done: lists.used > 0 && lists.covered === lists.used, detail: lists.used ? `${lists.covered} of ${lists.used} categories in use have inline, midline and final lists` : "Give products a category first" },
    { id: "email", who: "admin", title: "Email", done: !!smtpConfig(), detail: smtpConfig() ? "Set up" : "Password resets and alerts cannot be sent. The mailbox is set where the app runs, see docs/GO_ONLINE.md" },
  ];
  return { body: { steps } };
});
