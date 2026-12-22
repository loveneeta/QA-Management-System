import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";
import { reportWorkbook } from "@/lib/reports/xlsx";
import { reportPdf } from "@/lib/reports/pdf";

const exportSchema = z.object({
  format: z.enum(["csv", "json", "xlsx", "pdf"]),
  from: z.string().optional(),
  to: z.string().optional(),
  stage: z.string().optional(),
  status: z.string().optional(),
  sku: z.string().optional(),
  reportType: z.enum(["inspections", "kpi_summary", "defects"]).default("inspections"),
});

/**
 * RFC-4180 CSV cell escaping with formula-injection neutralization.
 */
function csvCell(value: unknown): string {
  let s = String(value ?? "");
  if (/^[\s]*[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
}

export async function POST(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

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
  const tenantId = session.user.tenantId;

  try {
    const exportResult = await withTenantContext(
      {
        tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        const compRes = await client.query(
          `SELECT name, code, watermark_text FROM companies WHERE id = $1`,
          [tenantId]
        );
        const companyInfo = compRes.rows[0];

        let rows: Record<string, unknown>[] = [];
        let headers: string[] = [];
        let rowMapper: (r: Record<string, unknown>) => unknown[] = () => [];

        const buildDateFilters = (alias: string, params: unknown[]) => {
          let sql = "";
          if (from) {
            params.push(from);
            sql += ` AND ${alias}.created_at >= $${params.length}::timestamptz`;
          }
          if (to) {
            params.push(to);
            sql += ` AND ${alias}.created_at <= $${params.length}::timestamptz`;
          }
          return sql;
        };

        if (reportType === "defects") {
          const params: unknown[] = [tenantId];
          let query = `
            SELECT d.defect_code, d.defect_category, d.severity, d.description,
                   d.action_recommended, d.piece_number, d.cad_x, d.cad_y,
                   qi.inspection_number, qi.stage, p.sku, p.name AS product_name,
                   po.order_number, d.created_at
            FROM qc_defects d
            JOIN qc_inspections qi ON qi.id = d.inspection_id AND qi.tenant_id = d.tenant_id
            JOIN production_orders po ON po.id = qi.order_id AND po.tenant_id = d.tenant_id
            JOIN products p ON p.id = qi.product_id AND p.tenant_id = d.tenant_id
            WHERE d.tenant_id = $1
          `;
          query += buildDateFilters("d", params);
          if (stage && stage !== "ALL") {
            params.push(stage);
            query += ` AND qi.stage = $${params.length}`;
          }
          if (sku) {
            params.push(`%${sku}%`);
            query += ` AND (p.sku ILIKE $${params.length} OR p.name ILIKE $${params.length})`;
          }
          query += ` ORDER BY d.created_at DESC LIMIT 2000`;
          rows = (await client.query(query, params)).rows;
          headers = [
            "Defect Code", "Category", "Severity", "Description", "Action Recommended",
            "Piece #", "CAD X", "CAD Y", "Inspection #", "Stage", "SKU", "Product",
            "Order #", "Created At",
          ];
          rowMapper = (r) => [
            r.defect_code, r.defect_category, r.severity, r.description, r.action_recommended,
            r.piece_number, r.cad_x, r.cad_y, r.inspection_number, r.stage, r.sku, r.product_name,
            r.order_number, r.created_at ? new Date(String(r.created_at)).toISOString() : "",
          ];
        } else if (reportType === "kpi_summary") {
          const params: unknown[] = [tenantId];
          let query = `
            SELECT qi.stage,
                   COUNT(*)::int AS total_inspections,
                   COALESCE(SUM(qi.inspected_quantity), 0)::int AS inspected_qty,
                   COALESCE(SUM(qi.accepted_quantity), 0)::int AS accepted_qty,
                   COALESCE(SUM(qi.rework_quantity), 0)::int AS rework_qty,
                   COALESCE(SUM(qi.rejected_quantity), 0)::int AS rejected_qty
            FROM qc_inspections qi
            WHERE qi.tenant_id = $1
          `;
          query += buildDateFilters("qi", params);
          if (stage && stage !== "ALL") {
            params.push(stage);
            query += ` AND qi.stage = $${params.length}`;
          }
          query += ` GROUP BY qi.stage ORDER BY qi.stage ASC`;
          rows = (await client.query(query, params)).rows;
          headers = [
            "Stage", "Total Inspections", "Inspected Qty", "Accepted Qty", "Rework Qty", "Rejected Qty",
          ];
          rowMapper = (r) => [
            r.stage, r.total_inspections, r.inspected_qty, r.accepted_qty, r.rework_qty, r.rejected_qty,
          ];
        } else {
          const params: unknown[] = [tenantId];
          let query = `
            SELECT qi.inspection_number, qi.stage, qi.status, qi.inspected_quantity,
                   qi.accepted_quantity, qi.rework_quantity, qi.rejected_quantity,
                   qi.is_reinspection, po.order_number, p.name AS product_name, p.sku,
                   p.finish, c.name AS customer_name, u.full_name AS inspector_name,
                   appr.full_name AS approved_by, dc.clearance_number,
                   qi.created_at, qi.approved_at
            FROM qc_inspections qi
            JOIN production_orders po ON po.id = qi.order_id AND po.tenant_id = qi.tenant_id
            JOIN products p ON p.id = qi.product_id AND p.tenant_id = qi.tenant_id
            LEFT JOIN customers c ON c.id = po.customer_id AND c.tenant_id = qi.tenant_id
            JOIN users u ON u.id = qi.inspector_id
            LEFT JOIN users appr ON appr.id = qi.approved_by
            LEFT JOIN qc_dispatch_clearances dc ON dc.inspection_id = qi.id AND dc.tenant_id = qi.tenant_id
            WHERE qi.tenant_id = $1
          `;
          query += buildDateFilters("qi", params);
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
          rows = (await client.query(query, params)).rows;
          headers = [
            "Inspection Number", "Stage", "Status", "Order Number", "Customer",
            "Product SKU", "Product Name", "Finish", "Inspected Qty", "Accepted Qty",
            "Rework Qty", "Rejected Qty", "Reinspection", "Inspector", "Approved By",
            "Dispatch Clearance", "Created At",
          ];
          rowMapper = (r) => [
            r.inspection_number, r.stage, r.status, r.order_number, r.customer_name || "",
            r.sku, r.product_name || "", r.finish || "", r.inspected_quantity, r.accepted_quantity,
            r.rework_quantity, r.rejected_quantity, r.is_reinspection ? "Yes" : "No",
            r.inspector_name || "", r.approved_by || "", r.clearance_number || "N/A",
            r.created_at ? new Date(String(r.created_at)).toISOString() : "",
          ];
        }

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

        const safeReportName = `QA_${reportType}_${companyInfo.code}_${new Date().toISOString().slice(0, 10)}`;

        if (format === "xlsx") {
          return { format, reportType, filename: `${safeReportName}.xlsx`,
            contentBase64: reportWorkbook([headers, ...rows.map(rowMapper)]), rowCount: rows.length };
        }
        if (format === "pdf") {
          return { format, reportType, filename: `${safeReportName}.pdf`,
            contentBase64: await reportPdf(`Quality report: ${reportType}`, headers, rows.map(rowMapper)), rowCount: rows.length };
        }
        if (format === "csv") {
          const csvRows = [headers.map(csvCell).join(",")];
          for (const r of rows) {
            csvRows.push(rowMapper(r).map(csvCell).join(","));
          }
          return {
            format: "csv",
            reportType,
            filename: `${safeReportName}.csv`,
            content: csvRows.join("\r\n"),
            rowCount: rows.length,
          };
        }

        return {
          format: "json",
          reportType,
          filename: `${safeReportName}.json`,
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
    );

    return NextResponse.json({ success: true, ...exportResult }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("POST /api/reports/export error:", error);
    return NextResponse.json({ error: "Failed to export report" }, { status: 500 });
  }
}
