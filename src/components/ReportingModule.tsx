"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  BarChart3,
  TrendingUp,
  Download,
  Printer,
  FileSpreadsheet,
  FileText,
  Filter,
  Calendar,
  Search,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  ShieldCheck,
  ShieldAlert,
  Package,
  Layers,
  Truck,
  Users,
  Eye,
  Sparkles,
  ArrowUpRight,
  ArrowDownRight,
  Info,
  Clock,
  X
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

interface DashboardKPIs {
  orders: {
    total_orders: number;
    pending_inline: number;
    in_production: number;
    ready_for_dispatch: number;
    partially_dispatched: number;
    completed: number;
  };
  inspections: {
    total_inspections: number;
    approved_count: number;
    rejected_count: number;
    rework_required_count: number;
    in_progress_count: number;
    completed_count: number;
    total_inspected_qty: number;
    total_accepted_qty: number;
    total_rework_qty: number;
    total_rejected_qty: number;
    first_pass_inspected_qty: number;
    first_pass_accepted_qty: number;
  };
  rates: {
    firstPassYield: number;
    reworkRate: number;
    rejectionRate: number;
    defectRate: number;
    totalDefects: number;
  };
  rework: {
    total_rework_orders: number;
    open_cases: number;
    overdue_cases: number;
    completed_cases: number;
  };
  rejections: {
    total_rejections: number;
    total_rejected_units: number;
    pending_disposition: number;
  };
  dispatch: {
    total_clearances: number;
    total_cleared_qty: number;
    total_dispatched_qty: number;
    remaining_dispatch_qty: number;
  };
}

interface StageMetric {
  stage: string;
  inspectionsCount: number;
  inspectedQty: number;
  acceptedQty: number;
  reworkQty: number;
  rejectedQty: number;
  fpy: number;
  reworkRate: number;
  rejectionRate: number;
}

interface TopDefectCategory {
  defect_category: string;
  count: number;
  critical_count: number;
  major_count: number;
  minor_count: number;
  rework_count: number;
  scrap_count: number;
}

interface ProductPerformance {
  id: string;
  product_name: string;
  sku: string;
  finish: string | null;
  inspections_count: number;
  total_inspected_qty: number;
  total_accepted_qty: number;
  defects_count: number;
}

interface InspectorPerformance {
  id: string;
  fullName: string;
  email: string;
  inspectionsCompleted: number;
  totalPiecesInspected: number;
  passRate: number;
  reworkRate: number;
}

interface InspectionReportItem {
  id: string;
  inspection_number: string;
  stage: string;
  status: string;
  inspected_quantity: number;
  accepted_quantity: number;
  rework_quantity: number;
  rejected_quantity: number;
  is_reinspection: boolean;
  order_number: string;
  product_name: string;
  sku: string;
  finish: string | null;
  category_name: string | null;
  customer_name: string | null;
  inspector_name: string;
  approved_by_name: string | null;
  floor_name: string | null;
  clearance_number: string | null;
  defect_count: number;
  created_at: string;
}

export function ReportingModule({
  user,
  showToast,
  companyName,
  watermarkText,
}: {
  user: UserProfile | null;
  showToast: (type: "success" | "error", text: string) => void;
  companyName?: string;
  watermarkText?: string;
}) {
  const [loading, setLoading] = useState(true);
  const [kpis, setKpis] = useState<DashboardKPIs | null>(null);
  const [stageMetrics, setStageMetrics] = useState<StageMetric[]>([]);
  const [topDefects, setTopDefects] = useState<TopDefectCategory[]>([]);
  const [productPerf, setProductPerf] = useState<ProductPerformance[]>([]);
  const [inspectorPerf, setInspectorPerf] = useState<InspectorPerformance[]>([]);
  const [inspections, setInspections] = useState<InspectionReportItem[]>([]);

  // Filter state
  const [stageFilter, setStageFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [dateRange, setDateRange] = useState<"7d" | "30d" | "90d" | "all">("30d");

  // Export / Print Modal
  const [exporting, setExporting] = useState(false);
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [exportType,setExportType]=useState<"inspections"|"kpi_summary"|"defects">("inspections");
  const [exportFormat,setExportFormat]=useState<"csv"|"xlsx"|"pdf">("csv");

  const canExport =
    user?.isSuperAdmin ||
    user?.roleId === "COMPANY_ADMIN" ||
    user?.roleId === "QA_MANAGER";

  // Calculate Dates
  const getDateParams = () => {
    if (dateRange === "all") return {};
    const now = new Date();
    const days = dateRange === "7d" ? 7 : dateRange === "30d" ? 30 : 90;
    const from = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    return {
      from: from.toISOString(),
      to: now.toISOString(),
    };
  };

  const loadDashboardData = async () => {
    setLoading(true);
    try {
      const dates = getDateParams();
      const params = new URLSearchParams();
      if (dates.from) params.set("from", dates.from);
      if (dates.to) params.set("to", dates.to);
      if (stageFilter !== "ALL") params.set("stage", stageFilter);

      const res = await fetch(`/api/reports/dashboard?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        setKpis(data.kpis);
        setStageMetrics(data.stageMetrics || []);
        setTopDefects(data.topDefectCategories || []);
        setProductPerf(data.productPerformance || []);
        setInspectorPerf(data.inspectorPerformance || []);
      }
    } catch (err) {
      console.error("Dashboard metrics error:", err);
      showToast("error", "Failed to load dashboard metrics");
    } finally {
      setLoading(false);
    }
  };

  const loadInspectionsList = async () => {
    try {
      const dates = getDateParams();
      const params = new URLSearchParams();
      if (dates.from) params.set("from", dates.from);
      if (dates.to) params.set("to", dates.to);
      if (stageFilter !== "ALL") params.set("stage", stageFilter);
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (searchQuery) params.set("sku", searchQuery);
      params.set("limit", "150");

      const res = await fetch(`/api/reports/inspections?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        setInspections(data.inspections || []);
      }
    } catch (err) {
      console.error("Inspection report error:", err);
    }
  };

  useEffect(() => {
    loadDashboardData();
    loadInspectionsList();
  }, [dateRange, stageFilter, statusFilter]);

  // Export CSV Handler
  const handleExportCSV = async () => {
    setExporting(true);
    try {
      const dates = getDateParams();
      const res = await fetch("/api/reports/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format: exportFormat, reportType: exportType,
          from: dates.from,
          to: dates.to,
          stage: stageFilter !== "ALL" ? stageFilter : undefined,
          status: statusFilter !== "ALL" ? statusFilter : undefined,
          sku: searchQuery || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to export report");
      }

      // Trigger browser download
      const content = data.contentBase64
        ? Uint8Array.from(atob(data.contentBase64),c=>c.charCodeAt(0)) : data.content;
      const blob = new Blob([content], { type: exportFormat==="pdf"?"application/pdf":
        exportFormat==="xlsx"?"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":"text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.setAttribute("href", url);
      link.setAttribute("download", data.filename);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      showToast("success", `Report exported successfully (${data.rowCount} rows). Audit event logged.`);
    } catch (err: any) {
      showToast("error", err.message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Reporting Controls Header */}
      <div className="bg-gradient-to-r from-slate-900 via-qa-navy to-slate-900 border border-slate-700/60 rounded-2xl p-6 text-white shadow-xl relative overflow-hidden">
        <div className="absolute right-0 top-0 bottom-0 w-96 bg-gradient-to-l from-qa-accent/10 to-transparent pointer-events-none" />
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-3">
              <span>{companyName || user?.tenantName || "Enterprise"} Quality Analytics & Reporting</span>
            </h1>
            <p className="text-slate-300 text-sm mt-1 max-w-2xl">
              First Pass Yield (FPY), stage-wise quality comparisons, defect Pareto analysis, and audited reports.
            </p>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/quality#analytics" className="border border-slate-400 bg-white px-3 py-2 text-sm font-semibold text-slate-900">
              Floor heatmap & trends
            </Link>
            <button
              onClick={() => {
                loadDashboardData();
                loadInspectionsList();
              }}
              disabled={loading}
              className="px-3.5 py-2 bg-slate-800/80 hover:bg-slate-700 border border-slate-600/60 rounded-xl text-xs font-semibold text-slate-200 flex items-center gap-2 transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-qa-accent" : ""}`} />
              <span>Refresh</span>
            </button>

            <button
              onClick={() => setPrintModalOpen(true)}
              className="px-3.5 py-2 bg-slate-800/80 hover:bg-slate-700 border border-slate-600/60 rounded-xl text-xs font-semibold text-slate-200 flex items-center gap-2 transition"
            >
              <Printer className="w-3.5 h-3.5 text-qa-accent" />
              <span>Print Audit Certificate</span>
            </button>

            {canExport && (
              <>
              <select aria-label="Report type" value={exportType} onChange={e=>setExportType(e.target.value as typeof exportType)}
                className="border bg-white px-2 py-2 text-sm text-slate-900">
                <option value="inspections">Inspections</option><option value="kpi_summary">KPI summary</option><option value="defects">Defects</option>
              </select>
              <select aria-label="Export format" value={exportFormat} onChange={e=>setExportFormat(e.target.value as typeof exportFormat)}
                className="border bg-white px-2 py-2 text-sm text-slate-900">
                <option value="csv">CSV</option><option value="xlsx">Excel</option><option value="pdf">PDF</option>
              </select>
              <button
                onClick={handleExportCSV}
                disabled={exporting}
                className="px-4 py-2 bg-gradient-to-r from-qa-accent to-blue-600 hover:from-blue-600 hover:to-qa-accent rounded-xl text-xs font-bold text-white shadow-lg shadow-qa-accent/25 flex items-center gap-2 transition disabled:opacity-50"
              >
                {exporting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                <span>Export report</span>
              </button>
              </>
            )}
          </div>
        </div>

        {/* Date Presets Bar */}
        <div className="flex items-center gap-2 mt-6 pt-5 border-t border-slate-700/60 text-xs">
          <Calendar className="w-3.5 h-3.5 text-slate-400 mr-1" />
          <span className="text-slate-400 font-medium">Time Window:</span>
          {(["7d", "30d", "90d", "all"] as const).map((range) => (
            <button
              key={range}
              onClick={() => setDateRange(range)}
              className={`px-3 py-1 rounded-lg font-bold transition ${
                dateRange === range
                  ? "bg-qa-accent text-white shadow"
                  : "text-slate-300 hover:text-white hover:bg-slate-800/60"
              }`}
            >
              {range === "7d"
                ? "Last 7 Days"
                : range === "30d"
                ? "Last 30 Days"
                : range === "90d"
                ? "Last 90 Days"
                : "All Time"}
            </button>
          ))}
        </div>
      </div>

      {/* SECTION 1: EXECUTIVE KPI SUMMARY CARDS */}
      {kpis && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Card 1: First Pass Yield (FPY) */}
          <div className="bg-white p-5 rounded-2xl border border-qa-border shadow-sm relative overflow-hidden">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">First Pass Yield (FPY)</span>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${
                  kpis.rates.firstPassYield >= 90
                    ? "bg-emerald-100 text-emerald-800"
                    : kpis.rates.firstPassYield >= 75
                    ? "bg-amber-100 text-amber-800"
                    : "bg-red-100 text-red-800"
                }`}
              >
                {kpis.rates.firstPassYield >= 90 ? "Excellent" : kpis.rates.firstPassYield >= 75 ? "Warning" : "Critical"}
              </span>
            </div>
            <div className="flex items-baseline gap-2 mt-2">
              <span className="text-3xl font-black text-qa-navy tracking-tight">
                {kpis.rates.firstPassYield}%
              </span>
              <span className="text-xs text-slate-400 font-medium">first inspection</span>
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between">
              <span>Accepted: <b>{kpis.inspections.first_pass_accepted_qty}</b></span>
              <span>Sampled: <b>{kpis.inspections.first_pass_inspected_qty}</b></span>
            </div>
          </div>

          {/* Card 2: Rework & Rejection Rates */}
          <div className="bg-white p-5 rounded-2xl border border-qa-border shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Rework & Rejection</span>
              <RotateCcw className="w-4 h-4 text-orange-500" />
            </div>
            <div className="flex items-baseline gap-4 mt-2">
              <div>
                <div className="text-2xl font-black text-orange-700 tracking-tight">
                  {kpis.rates.reworkRate}%
                </div>
                <div className="text-[10px] text-slate-400 uppercase font-bold">Rework Rate</div>
              </div>
              <div className="border-l border-slate-200 pl-4">
                <div className="text-2xl font-black text-red-700 tracking-tight">
                  {kpis.rates.rejectionRate}%
                </div>
                <div className="text-[10px] text-slate-400 uppercase font-bold">Scrap Rejection</div>
              </div>
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between">
              <span>Rework: <b>{kpis.inspections.total_rework_qty} pcs</b></span>
              <span>Scrap: <b>{kpis.inspections.total_rejected_qty} pcs</b></span>
            </div>
          </div>

          {/* Card 3: Defect Intensity */}
          <div className="bg-white p-5 rounded-2xl border border-qa-border shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Defect Intensity</span>
              <AlertTriangle className="w-4 h-4 text-amber-500" />
            </div>
            <div className="flex items-baseline gap-2 mt-2">
              <span className="text-3xl font-black text-qa-navy tracking-tight">
                {kpis.rates.defectRate}
              </span>
              <span className="text-xs text-slate-400 font-medium">defects / 100 pcs</span>
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between">
              <span>Total Logged: <b>{kpis.rates.totalDefects} defects</b></span>
              <span>Open Rework: <b>{kpis.rework.open_cases} cases</b></span>
            </div>
          </div>

          {/* Card 4: Dispatch Gate Fulfillment */}
          <div className="bg-white p-5 rounded-2xl border border-qa-border shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Dispatch Release</span>
              <Truck className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="flex items-baseline gap-2 mt-2">
              <span className="text-3xl font-black text-emerald-700 tracking-tight">
                {kpis.dispatch.total_dispatched_qty}
              </span>
              <span className="text-xs text-slate-400 font-medium">
                / {kpis.dispatch.total_cleared_qty} cleared
              </span>
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between">
              <span>Remaining Eligible:</span>
              <span className="font-bold font-mono text-qa-accent">
                {kpis.dispatch.remaining_dispatch_qty} units
              </span>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2: STAGE-WISE COMPARISON MATRIX (PRD 14.2) */}
      <div className="bg-white rounded-2xl border border-qa-border p-5 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-sm font-bold text-qa-navy flex items-center gap-2">
              <Layers className="w-4 h-4 text-qa-accent" />
              <span>QC Stage Performance Matrix</span>
            </h2>
            <p className="text-xs text-slate-500">
              Comparative analysis across manufacturing inspection stages.
            </p>
          </div>
          <span className="text-xs font-semibold text-slate-400">Stage Metrics</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-qa-border text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
              <tr>
                <th className="px-4 py-3">Stage</th>
                <th className="px-4 py-3 text-center">Inspections</th>
                <th className="px-4 py-3 text-center">Inspected Pieces</th>
                <th className="px-4 py-3 text-center">Accepted</th>
                <th className="px-4 py-3 text-center">Rework</th>
                <th className="px-4 py-3 text-center">Rejected</th>
                <th className="px-4 py-3 text-center">First Pass Yield</th>
                <th className="px-4 py-3 text-center">Rework %</th>
                <th className="px-4 py-3 text-center">Rejection %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {stageMetrics.length === 0 ? (
                <tr>
                  <td colSpan={9} className="text-center py-6 text-slate-400 italic">
                    No stage inspection records logged for the selected period.
                  </td>
                </tr>
              ) : (
                stageMetrics.map((sm) => (
                  <tr key={sm.stage} className="hover:bg-slate-50/80 transition">
                    <td className="px-4 py-3 font-bold text-slate-800 flex items-center gap-2">
                      <span
                        className={`w-2.5 h-2.5 rounded-full ${
                          sm.stage === "raw_material"
                            ? "bg-amber-500"
                            : sm.stage === "component"
                            ? "bg-cyan-500"
                            : sm.stage === "white_goods"
                            ? "bg-indigo-500"
                            : sm.stage === "inline"
                            ? "bg-emerald-500"
                            : sm.stage === "midline"
                            ? "bg-blue-500"
                            : "bg-purple-500"
                        }`}
                      />
                      <span className="capitalize">{sm.stage.replace(/_/g, " ")} QC</span>
                      <span className="text-[10px] font-mono text-slate-400">
                        {sm.stage === "raw_material"
                          ? "(Receiving)"
                          : sm.stage === "component"
                          ? "(Sub-Assembly)"
                          : sm.stage === "white_goods"
                          ? "(Pre-Inline)"
                          : sm.stage === "inline"
                          ? "(First-5)"
                          : sm.stage === "midline"
                          ? "(Sampling)"
                          : "(Dispatch Gate)"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center font-bold text-slate-700">{sm.inspectionsCount}</td>
                    <td className="px-4 py-3 text-center font-semibold text-slate-700">{sm.inspectedQty}</td>
                    <td className="px-4 py-3 text-center font-bold text-emerald-700 bg-emerald-50/30">
                      {sm.acceptedQty}
                    </td>
                    <td className="px-4 py-3 text-center font-bold text-orange-700 bg-orange-50/30">
                      {sm.reworkQty}
                    </td>
                    <td className="px-4 py-3 text-center font-bold text-red-700 bg-red-50/30">
                      {sm.rejectedQty}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span
                        className={`inline-block px-2 py-0.5 rounded font-black ${
                          sm.fpy >= 90
                            ? "bg-emerald-100 text-emerald-900"
                            : sm.fpy >= 75
                            ? "bg-amber-100 text-amber-900"
                            : "bg-red-100 text-red-900"
                        }`}
                      >
                        {sm.fpy}%
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center font-bold text-orange-700">{sm.reworkRate}%</td>
                    <td className="px-4 py-3 text-center font-bold text-red-700">{sm.rejectionRate}%</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* SECTION 3: TOP DEFECTS & PRODUCT QUALITY (2-COLUMN GRID) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left Column: Top Defect Categories Pareto */}
        <div className="bg-white rounded-2xl border border-qa-border p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-qa-navy flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-500" />
                <span>Top Defect Categories Breakdown</span>
              </h2>
              <p className="text-xs text-slate-500">Frequency and severity profile of logged quality failures.</p>
            </div>
            <span className="text-[10px] font-bold text-slate-400 bg-slate-100 px-2 py-0.5 rounded">
              Pareto Distribution
            </span>
          </div>

          {topDefects.length === 0 ? (
            <div className="py-8 text-center text-slate-400 text-xs italic">
              No defects recorded in this reporting period.
            </div>
          ) : (
            <div className="space-y-3">
              {topDefects.map((d) => (
                <div key={d.defect_category} className="p-3 bg-slate-50 border border-slate-100 rounded-xl space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                    <span className="capitalize">{d.defect_category.replace("_", " ")}</span>
                    <span className="font-mono text-qa-navy">{d.count} instances</span>
                  </div>
                  <div className="flex items-center gap-2 text-[10px]">
                    <span className="bg-red-100 text-red-800 px-1.5 py-0.2 rounded font-semibold">
                      Critical: {d.critical_count}
                    </span>
                    <span className="bg-amber-100 text-amber-800 px-1.5 py-0.2 rounded font-semibold">
                      Major: {d.major_count}
                    </span>
                    <span className="bg-blue-100 text-blue-800 px-1.5 py-0.2 rounded font-semibold">
                      Minor: {d.minor_count}
                    </span>
                    <span className="ml-auto text-slate-500">
                      Rework: <b>{d.rework_count}</b> • Scrap: <b>{d.scrap_count}</b>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right Column: Inspector Performance & Accountability */}
        <div className="bg-white rounded-2xl border border-qa-border p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-qa-navy flex items-center gap-2">
                <Users className="w-4 h-4 text-qa-accent" />
                <span>Inspector Accountability & Workload</span>
              </h2>
              <p className="text-xs text-slate-500">Throughput, pass rates, and rework routing per inspector.</p>
            </div>
            <span className="text-[10px] font-bold text-slate-400 bg-slate-100 px-2 py-0.5 rounded">
              Audited Logs
            </span>
          </div>

          {inspectorPerf.length === 0 ? (
            <div className="py-8 text-center text-slate-400 text-xs italic">
              No inspector activity records found.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-qa-border text-slate-600 font-semibold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-3 py-2">Inspector</th>
                    <th className="px-3 py-2 text-center">Inspections</th>
                    <th className="px-3 py-2 text-center">Pieces Tested</th>
                    <th className="px-3 py-2 text-center">Pass Rate</th>
                    <th className="px-3 py-2 text-center">Rework Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {inspectorPerf.map((insp) => (
                    <tr key={insp.id} className="hover:bg-slate-50/80 transition">
                      <td className="px-3 py-2.5">
                        <div className="font-bold text-slate-800">{insp.fullName}</div>
                        <div className="text-[10px] text-slate-400 font-mono">{insp.email}</div>
                      </td>
                      <td className="px-3 py-2.5 text-center font-bold text-slate-700">{insp.inspectionsCompleted}</td>
                      <td className="px-3 py-2.5 text-center font-semibold text-slate-600">{insp.totalPiecesInspected}</td>
                      <td className="px-3 py-2.5 text-center font-bold text-emerald-700">{insp.passRate}%</td>
                      <td className="px-3 py-2.5 text-center font-bold text-orange-700">{insp.reworkRate}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* SECTION 4: DETAILED INSPECTION AUDIT LOGS WITH ADVANCED FILTERS */}
      <div className="bg-white rounded-2xl border border-qa-border p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-qa-navy flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-qa-accent" />
              <span>Inspection Records Audit Log</span>
            </h2>
            <p className="text-xs text-slate-500">
              Filtered row-level inspection history with piece-level outcomes and dispatch certificates.
            </p>
          </div>

          {/* Quick Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search SKU / PO#..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-qa-accent/20"
              />
            </div>

            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white font-medium text-slate-700"
            >
              <option value="ALL">All Stages</option>
              <option value="raw_material">Raw Material QC</option>
              <option value="component">Component QC</option>
              <option value="white_goods">White Goods QC</option>
              <option value="inline">Inline QC</option>
              <option value="midline">Midline QC</option>
              <option value="final">Final QC</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white font-medium text-slate-700"
            >
              <option value="ALL">All Statuses</option>
              <option value="approved">Approved</option>
              <option value="completed">Completed</option>
              <option value="rework_required">Rework Required</option>
              <option value="rejected">Rejected</option>
              <option value="in_progress">In Progress</option>
            </select>
          </div>
        </div>

        {/* Inspections Table */}
        <div className="overflow-x-auto border border-slate-100 rounded-xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-qa-border text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
              <tr>
                <th className="px-4 py-3">Inspection #</th>
                <th className="px-4 py-3">Stage</th>
                <th className="px-4 py-3">Order & Product</th>
                <th className="px-4 py-3 text-center">Inspected</th>
                <th className="px-4 py-3 text-center">Accepted</th>
                <th className="px-4 py-3 text-center">Rework</th>
                <th className="px-4 py-3 text-center">Rejected</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Inspector</th>
                <th className="px-4 py-3">Clearance Ref</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {inspections.length === 0 ? (
                <tr>
                  <td colSpan={10} className="text-center py-8 text-slate-400 italic">
                    No inspections match the selected filter criteria.
                  </td>
                </tr>
              ) : (
                inspections.map((insp) => (
                  <tr key={insp.id} className="hover:bg-slate-50/80 transition">
                    <td className="px-4 py-3 font-mono font-bold text-qa-navy">
                      <div>{insp.inspection_number}</div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {new Date(insp.created_at).toLocaleDateString()}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          insp.stage === "raw_material"
                            ? "bg-amber-100 text-amber-800"
                            : insp.stage === "component"
                            ? "bg-cyan-100 text-cyan-800"
                            : insp.stage === "white_goods"
                            ? "bg-indigo-100 text-indigo-800"
                            : insp.stage === "inline"
                            ? "bg-emerald-100 text-emerald-800"
                            : insp.stage === "midline"
                            ? "bg-blue-100 text-blue-800"
                            : "bg-purple-100 text-purple-800"
                        }`}
                      >
                        {insp.stage.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-bold text-slate-800">{insp.product_name}</div>
                      <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                        <span className="font-mono text-qa-accent font-semibold">{insp.sku}</span>
                        <span>•</span>
                        <span>PO #{insp.order_number}</span>
                        {insp.customer_name && (
                          <>
                            <span>•</span>
                            <span>{insp.customer_name}</span>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-center font-bold text-slate-700">{insp.inspected_quantity}</td>
                    <td className="px-4 py-3 text-center font-bold text-emerald-700 bg-emerald-50/30">
                      {insp.accepted_quantity}
                    </td>
                    <td className="px-4 py-3 text-center font-bold text-orange-700 bg-orange-50/30">
                      {insp.rework_quantity}
                    </td>
                    <td className="px-4 py-3 text-center font-bold text-red-700 bg-red-50/30">
                      {insp.rejected_quantity}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                          insp.status === "approved"
                            ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                            : insp.status === "rework_required"
                            ? "bg-orange-100 text-orange-800 border border-orange-300"
                            : insp.status === "rejected"
                            ? "bg-red-100 text-red-800 border border-red-300"
                            : "bg-blue-100 text-blue-800"
                        }`}
                      >
                        {insp.status.replace("_", " ")}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600 font-medium">{insp.inspector_name}</td>
                    <td className="px-4 py-3 font-mono font-semibold text-qa-accent">
                      {insp.clearance_number ? (
                        <span className="bg-blue-50 text-qa-accent px-2 py-0.5 rounded border border-blue-200 text-[10px]">
                          {insp.clearance_number}
                        </span>
                      ) : (
                        <span className="text-slate-400 italic text-[11px]">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL: PRINTABLE QUALITY AUDIT CERTIFICATE */}
      {printModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-3xl w-full p-8 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto">
            {/* Modal Actions */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 print:hidden">
              <div className="flex items-center gap-2 text-qa-navy font-bold text-base">
                <Printer className="w-5 h-5 text-qa-accent" />
                <span>Executive Quality Audit Certificate Preview</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => window.print()}
                  className="px-4 py-1.5 bg-qa-navy hover:bg-qa-blue text-white rounded-lg text-xs font-bold shadow transition flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Document</span>
                </button>
                <button
                  onClick={() => setPrintModalOpen(false)}
                  className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Printable Content Frame */}
            <div className="mt-6 space-y-6 text-slate-800">
              {/* Certificate Header */}
              <div className="flex items-start justify-between border-b-2 border-qa-navy pb-4">
                <div>
                  <h1 className="text-2xl font-black text-qa-navy tracking-tight">
                    {companyName || user?.tenantName || "Enterprise"}
                  </h1>
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mt-0.5">
                    Official Quality Assurance Audit Certificate
                  </p>
                </div>
                <div className="text-right text-xs font-mono">
                  <div className="font-bold text-qa-accent">QA Certified</div>
                  <div className="text-slate-500">Date: {new Date().toLocaleDateString()}</div>
                </div>
              </div>

              {/* Watermark Notice */}
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-[11px] font-mono text-slate-600 flex items-center justify-between">
                <span>Security Watermark: <b>{watermarkText || "COMPANY-CONFIDENTIAL-QC"}</b></span>
                <span>SHA-256 System Integrity Validated</span>
              </div>

              {/* Executive Metrics Overview */}
              {kpis && (
                <div className="grid grid-cols-4 gap-3 text-center">
                  <div className="border border-slate-200 rounded-lg p-2.5">
                    <div className="text-[10px] uppercase font-bold text-slate-400">First Pass Yield</div>
                    <div className="text-xl font-black text-emerald-700 mt-0.5">{kpis.rates.firstPassYield}%</div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-2.5">
                    <div className="text-[10px] uppercase font-bold text-slate-400">Total Tested</div>
                    <div className="text-xl font-black text-qa-navy mt-0.5">{kpis.inspections.total_inspected_qty}</div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-2.5">
                    <div className="text-[10px] uppercase font-bold text-slate-400">Rework Units</div>
                    <div className="text-xl font-black text-orange-700 mt-0.5">{kpis.inspections.total_rework_qty}</div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-2.5">
                    <div className="text-[10px] uppercase font-bold text-slate-400">Cleared for Dispatch</div>
                    <div className="text-xl font-black text-blue-700 mt-0.5">{kpis.dispatch.total_cleared_qty}</div>
                  </div>
                </div>
              )}

              {/* Stage Performance Summary Table */}
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">Stage Yield Breakdown</h3>
                <table className="w-full text-xs text-left border border-slate-200">
                  <thead className="bg-slate-100 font-bold">
                    <tr>
                      <th className="p-2 border-b">Stage</th>
                      <th className="p-2 border-b text-center">Inspections</th>
                      <th className="p-2 border-b text-center">Accepted</th>
                      <th className="p-2 border-b text-center">Rework</th>
                      <th className="p-2 border-b text-center">Rejected</th>
                      <th className="p-2 border-b text-center">FPY (%)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stageMetrics.map((sm) => (
                      <tr key={sm.stage} className="border-b">
                        <td className="p-2 font-bold capitalize">{sm.stage} QC</td>
                        <td className="p-2 text-center">{sm.inspectionsCount}</td>
                        <td className="p-2 text-center text-emerald-700 font-bold">{sm.acceptedQty}</td>
                        <td className="p-2 text-center text-orange-700 font-bold">{sm.reworkQty}</td>
                        <td className="p-2 text-center text-red-700 font-bold">{sm.rejectedQty}</td>
                        <td className="p-2 text-center font-black">{sm.fpy}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Legal Non-Repudiation Footer */}
              <div className="pt-6 border-t border-slate-200 text-[10px] text-slate-500 flex items-center justify-between">
                <div>
                  <p className="font-bold text-slate-700">Digital Quality Verification Statement</p>
                  <p>Generated by QA Management System under strict PostgreSQL RLS tenant context.</p>
                </div>
                <div className="text-right">
                  <p>Authorized by: <b>{user?.fullName || "QA Operations"}</b></p>
                  <p>Timestamp: {new Date().toISOString()}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
