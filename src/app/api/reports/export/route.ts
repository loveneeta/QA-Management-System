import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";

const exportSchema = z.object({
  format: z.enum(["csv", "json"]),
  from: z.string().optional(),
  to: z.string().optional(),
  stage: z.string().optional(),
  status: z.string().optional(),
  sku: z.string().optional(),
  reportType: z.enum(["inspections", "kpi_summary", "defects"]).default("inspections"),
});

export async function POST(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  // Permission check: must have reports:export
  if (!hasPermission(session.user.roleId, "reports:export") && !session.user.isSuperAdmin) {
    return NextResponse.json(
      { error: "Forbidden: You lack permissions to export company quality reports." },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = exportSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const { format, from, to, stage, status, sku, reportType } = parsed.data;

  try {
    const exportResult = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        const tenantId = session.user.tenantId;

        // Fetch company watermark and name
        const compRes = await client.query(
          `SELECT name, code, watermark_text FROM companies WHERE id = $1`,
          [tenantId]
        );
        const companyInfo = compRes.rows[0];

        let query = `
          SELECT 
            qi.inspection_number,
            qi.stage,
            qi.status,
            qi.inspected_quantity,
            qi.accepted_quantity,
            qi.rework_quantity,
            qi.rejected_quantity,
            qi.is_reinspection,
            po.order_number,
            p.name AS product_name,
            p.sku,
            p.finish,
            c.name AS customer_name,
            u.full_name AS inspector_name,
            appr.full_name AS approved_by,
            dc.clearance_number,
            qi.created_at,
            qi.approved_at
          FROM qc_inspections qi
          JOIN production_orders po ON po.id = qi.order_id AND po.tenant_id = qi.tenant_id
          JOIN products p ON p.id = qi.product_id AND p.tenant_id = qi.tenant_id
          LEFT JOIN customers c ON c.id = po.customer_id AND c.tenant_id = qi.tenant_id
          JOIN users u ON u.id = qi.inspector_id
          LEFT JOIN users appr ON appr.id = qi.approved_by
          LEFT JOIN qc_dispatch_clearances dc ON dc.inspection_id = qi.id AND dc.tenant_id = qi.tenant_id
          WHERE qi.tenant_id = $1
        `;
        const params: unknown[] = [tenantId];

        if (from) {
          params.push(from);
          query += ` AND qi.created_at >= $${params.length}::timestamptz`;
        }
        if (to) {
          params.push(to);
          query += ` AND qi.created_at <= $${params.length}::timestamptz`;
        }
        if (stage && stage !== "ALL") {
          params.push(stage);
          query += ` AND qi.stage = $${params.length}`;
        }
        if (status && status !== "ALL") {
          params.push(status);
          query += ` AND qi.status = $${params.length}`;
        }
        if (sku) {
          params.push(`%${sku}%`);
          query += ` AND (p.sku ILIKE $${params.length} OR p.name ILIKE $${params.length})`;
        }

        query += ` ORDER BY qi.created_at DESC LIMIT 1000`;

        const res = await client.query(query, params);
        const rows = res.rows;

        // Append-only Audit Trail: Log REPORT_EXPORTED
        await recordAuditEvent({
          tenantId,
          userId: session.user.userId,
          actorRole: session.user.roleId,
          action: "REPORT_EXPORTED",
          entityType: "reports",
          entityId: null,
          changes: {
            format,
            reportType,
            rowCount: rows.length,
            filters: { from, to, stage, status, sku },
            companyCode: companyInfo.code,
            watermark: companyInfo.watermark_text,
            exportedAt: new Date().toISOString(),
          },
        });

        if (format === "csv") {
          // Generate RFC-4180 CSV
          const headers = [
            "Inspection Number",
            "Stage",
            "Status",
            "Order Number",
            "Customer",
            "Product SKU",
            "Product Name",
            "Finish",
            "Inspected Qty",
            "Accepted Qty",
            "Rework Qty",
            "Rejected Qty",
            "Reinspection",
            "Inspector",
            "Approved By",
            "Dispatch Clearance",
            "Created At",
          ];

          const csvRows = [headers.join(",")];
          for (const r of rows) {
            const values = [
              r.inspection_number,
              r.stage,
              r.status,
              r.order_number,
              `"${(r.customer_name || "").replace(/"/g, '""')}"`,
              r.sku,
              `"${(r.product_name || "").replace(/"/g, '""')}"`,
              `"${(r.finish || "").replace(/"/g, '""')}"`,
              r.inspected_quantity,
              r.accepted_quantity,
              r.rework_quantity,
              r.rejected_quantity,
              r.is_reinspection ? "Yes" : "No",
              `"${(r.inspector_name || "").replace(/"/g, '""')}"`,
              `"${(r.approved_by || "").replace(/"/g, '""')}"`,
              r.clearance_number || "N/A",
              r.created_at ? new Date(r.created_at).toISOString() : "",
            ];
            csvRows.push(values.join(","));
          }

          return {
            format: "csv",
            filename: `QA_Report_${companyInfo.code}_${new Date().toISOString().slice(0, 10)}.csv`,
            content: csvRows.join("\r\n"),
            rowCount: rows.length,
          };
        } else {
          return {
            format: "json",
            filename: `QA_Report_${companyInfo.code}_${new Date().toISOString().slice(0, 10)}.json`,
            data: rows,
            rowCount: rows.length,
            metadata: {
              company: companyInfo.name,
              code: companyInfo.code,
              watermark: companyInfo.watermark_text,
              generatedAt: new Date().toISOString(),
            },
          };
        }
      }
    );

    return NextResponse.json({ success: true, ...exportResult });
  } catch (error: any) {
    console.error("POST /api/reports/export error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to export report" },
      { status: 500 }
    );
  }
}
