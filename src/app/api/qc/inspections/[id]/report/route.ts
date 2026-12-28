import { NextRequest, NextResponse } from "next/server";
import { withTenantContext } from "@/db";
import { assignedInspectionScope } from "@/lib/auth/inspection-scope";
import { hasPermission } from "@/lib/auth/roles";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { DRAWING_COLUMNS, productPicture, renderDrawing } from "@/lib/products/pictures";
import { loadInspectionReport, ReportNotReady } from "@/lib/qc/inspection-report";
import { readLogo } from "@/lib/company/logo";
import { inspectionReportPdf, MAX_REPORT_PHOTOS } from "@/lib/qc/inspection-report-pdf";
import { getTenantFile } from "@/lib/storage";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** One inspection report: JSON for the screen, or a PDF with ?format=pdf. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return reply({ error: "Invalid inspection ID." }, 400);
  const session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return reply({ error: "Unauthorized" }, 401);
  const { tenantId, userId, roleId, isSuperAdmin } = session.user;
  const all = isSuperAdmin || ["qc:read_all", "reports:read_all", "reports:view_all"].some((p) => hasPermission(roleId, p));
  if (!all && !hasPermission(roleId, "qc:read_assigned")) return reply({ error: "Your role cannot view inspections." }, 403);
  const pdf = req.nextUrl.searchParams.get("format") === "pdf";
  try {
    const found = await withTenantContext({ tenantId, userId, isSuperAdmin }, async (client) => {
      const visible = await client.query(`SELECT 1 FROM qc_inspections qi WHERE qi.tenant_id=$1 AND qi.id=$2 ${all ? "" : `AND ${assignedInspectionScope(roleId, 3)}`}`, all ? [tenantId, id] : [tenantId, id, userId]);
      const report = visible.rowCount ? await loadInspectionReport(client, tenantId, id) : null;
      if (!report || !pdf) return report && { report };
      // Defect photos first, so they are never the ones left out.
      const wanted = [...new Set([...report.defects.map((d) => d.photoId), ...report.photos.map((p) => p.id)])].filter((x): x is string => !!x).slice(0, MAX_REPORT_PHOTOS);
      const files = (await client.query("SELECT id,watermarked_file_path,sha256_watermarked FROM qc_evidence WHERE tenant_id=$1 AND id=ANY($2::uuid[])", [tenantId, wanted])).rows;
      const drawing = report.drawing && (await client.query(`SELECT ${DRAWING_COLUMNS} FROM product_drawings d WHERE d.tenant_id=$1 AND d.id=$2`, [tenantId, report.drawing.id])).rows[0];
      return { report, files, drawing, product: await productPicture(client, tenantId, report.product.id, "full") };
    });
    if (!found) return reply({ error: "Inspection not found, or you do not have access to it." }, 404);
    if (!("files" in found) || !found.files) return reply({ report: found.report });
    const { report, files, drawing, product } = found;
    const photos = new Map<string, Buffer>();
    await Promise.all(files.map(async (f) => {
      const file = await getTenantFile({ tenantId, subfolder: `evidence/${id}`, fileName: String(f.watermarked_file_path).split("/").pop()! });
      // A photo that no longer matches its fingerprint must not appear as evidence.
      if (file && file.sha256Checksum === f.sha256_watermarked) photos.set(f.id, file.buffer);
    }));
    const pins = report.defects.filter((d) => d.x !== null && d.y !== null).map((d) => ({ x: d.x!, y: d.y!, label: String(d.no) }));
    const bytes = await inspectionReportPdf(report, { photos, logo: await readLogo(tenantId), product: product?.data || null, drawing: drawing && pins.length ? await renderDrawing(tenantId, drawing, 1400, 560, pins) : null });
    const name = `${report.number}-${report.product.sku}.pdf`.replace(/[^\w.-]+/g, "_");
    return new NextResponse(new Uint8Array(bytes), { headers: { "Content-Type": "application/pdf", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `${req.nextUrl.searchParams.get("download") === "1" ? "attachment" : "inline"}; filename="${name}"` } });
  } catch (error) {
    if (error instanceof ReportNotReady) return reply({ error: error.message }, 409);
    console.error("Inspection report:", error);
    return reply({ error: "The report could not be prepared. Try again." }, 500);
  }
}
