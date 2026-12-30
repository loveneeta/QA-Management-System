"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { ProductPhoto } from "@/components/ProductPhoto";
import { openRecord } from "@/lib/use-open-new";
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
  times: { inspectionHours: number | null; inspections: number; repairHours: number | null; repairs: number };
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
    awaiting_decision_count: number;
  };
  rates: {
    firstPassYield: number | null;
    reworkRate: number | null;
    rejectionRate: number | null;
    defectRate: number | null;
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
  fpy: number | null;
  reworkRate: number | null;
  rejectionRate: number | null;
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
  fpy: number | null;
  defectsPer100: number | null;
}

interface InspectorPerformance {
  id: string;
  fullName: string;
  email: string;
  inspectionsCompleted: number;
  totalPiecesInspected: number;
  passRate: number | null;
  reworkRate: number | null;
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

const duration = (h: number | null) => h === null ? "No data" : h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${+h.toFixed(1)} hours` : `${+(h / 24).toFixed(1)} days`;
const percent = (value: number | null) => (value === null ? "No data" : `${value}%`);
const PERIODS = { "7d": "Last 7 days", "30d": "Last 30 days", "90d": "Last 90 days", all: "All time" } as const;
/** Colour never carries the meaning alone: the label is always shown with it. */
const yieldLevel = (value: number | null) => value === null ? { label: "No data", style: "is-info" } : value >= 90 ? { label: "On target", style: "is-ok" } : value >= 75 ? { label: "Below target", style: "is-warn" } : { label: "Needs action", style: "is-bad" };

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
  const [picked, setPicked] = useState({ customerId: "", categoryId: "", inspectorId: "", defectCategory: "" });
  const [choices, setChoices] = useState<Record<"customers" | "categories" | "inspectors" | "defects", { id: string; name: string }[]>>({ customers: [], categories: [], inspectors: [], defects: [] });
  useEffect(() => { fetch("/api/reports/filters", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((d) => d && setChoices(d)).catch(() => {}); }, []);
  const chosen = Object.entries(picked).filter(([, v]) => v);
  const [loadError, setLoadError] = useState("");
  const [total, setTotal] = useState(0);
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
      for (const [k, v] of chosen) params.set(k, v);

      const res = await fetch(`/api/reports/dashboard?${params.toString()}`);
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "The report could not be loaded.");
      {
        setLoadError("");
        setKpis(data.kpis);
        setStageMetrics(data.stageMetrics || []);
        setTopDefects(data.topDefectCategories || []);
        setProductPerf(data.productPerformance || []);
        setInspectorPerf(data.inspectorPerformance || []);
      }
    } catch (err) {
      setKpis(null); setStageMetrics([]); setTopDefects([]); setProductPerf([]); setInspectorPerf([]);
      setLoadError(err instanceof Error ? err.message : "The report could not be loaded.");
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
      for (const [k, v] of chosen) params.set(k, v);
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (searchQuery) params.set("sku", searchQuery);
      params.set("limit", "150");

      const res = await fetch(`/api/reports/inspections?${params.toString()}`);
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Inspections could not be loaded.");
      setInspections(data.inspections || []);
      setTotal(data.total || 0);
    } catch (err) {
      setInspections([]); setTotal(0);
      setLoadError(err instanceof Error ? err.message : "Inspections could not be loaded.");
    }
  };

  useEffect(() => {
    void loadDashboardData();
  }, [dateRange, stageFilter, picked]);
  useEffect(() => {
    const timer = setTimeout(() => void loadInspectionsList(), searchQuery ? 300 : 0);
    return () => clearTimeout(timer);
  }, [dateRange, stageFilter, statusFilter, searchQuery, picked]);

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
          ...Object.fromEntries(chosen),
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

      showToast("success", data.totalRows > data.rowCount ? `Exported the newest ${data.rowCount} of ${data.totalRows} rows. Choose a shorter period to get the rest.` : `Exported ${data.rowCount} rows.`);
    } catch (err: any) {
      showToast("error", err.message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Reporting Controls Header */}
      <div className=" banner">
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-qa-navy flex items-center gap-3">
              Reports
            </h1>
            <p className="text-qa-muted text-sm mt-1 max-w-2xl">
              First pass yield, results by stage and the most common defects.
            </p>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {canExport && <Link href="/quality#analytics" className="border border-slate-400 bg-white px-3 py-2 text-sm font-semibold text-slate-900">
              Floor heatmap & trends
            </Link>}
            <button
              onClick={() => {
                loadDashboardData();
                loadInspectionsList();
              }}
              disabled={loading}
              className="px-3.5 py-2 bg-white border border-qa-border rounded-xl text-xs font-semibold text-qa-navy flex items-center gap-2 transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-qa-accent" : ""}`} />
              <span>Refresh</span>
            </button>

            <button
              onClick={() => setPrintModalOpen(true)}
              className="px-3.5 py-2 bg-white border border-qa-border rounded-xl text-xs font-semibold text-qa-navy flex items-center gap-2 transition"
            >
              <Printer className="w-3.5 h-3.5 text-qa-accent" />
              <span>Print summary</span>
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
                className="px-4 py-2 bg-qa-navy rounded-xl text-xs font-bold text-white flex items-center gap-2 transition disabled:opacity-50"
              >
                {exporting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                <span>Export report</span>
              </button>
              </>
            )}
          </div>
        </div>

        {/* Date Presets Bar */}
        <div className="flex items-center gap-2 mt-6 pt-5 border-t border-qa-border text-xs">
          <Calendar className="w-3.5 h-3.5 text-qa-muted mr-1" />
          <span className="text-qa-muted font-medium">Period:</span>
          {(["7d", "30d", "90d", "all"] as const).map((range) => (
            <button
              key={range}
              onClick={() => setDateRange(range)}
              className={`px-3 py-1 rounded-lg font-bold transition ${
                dateRange === range
                  ? "bg-qa-accent text-white shadow"
                  : "text-qa-muted hover:bg-qa-bg"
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
            <select aria-label="Stage"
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
        </div>
        <div className="report-filters">{([["customerId", "Customer", choices.customers], ["categoryId", "Product category", choices.categories], ["inspectorId", "Inspector", choices.inspectors], ["defectCategory", "Defect type", choices.defects]] as const).map(([key, label, list]) =>
            <label key={key} className="field">{label}<select value={picked[key]} onChange={(e) => setPicked((p) => ({ ...p, [key]: e.target.value }))}><option value="">All</option>{list.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>)}
          {chosen.length > 0 && <button type="button" className="btn" onClick={() => setPicked({ customerId: "", categoryId: "", inspectorId: "", defectCategory: "" })}>Clear filters</button>}</div>
      </div>

      {loadError && <p role="alert" className="alert is-error">{loadError} <button type="button" className="btn" onClick={() => { void loadDashboardData(); void loadInspectionsList(); }}>Try again</button></p>}
      {kpis && <p className="hint">{PERIODS[dateRange]}{stageFilter === "ALL" ? "" : `, ${stageFilter.replaceAll("_", " ")} only`}: {kpis.inspections.total_inspections} finished inspections. {kpis.inspections.in_progress_count > 0 ? `${kpis.inspections.in_progress_count} still being checked are left out until they are submitted.` : ""} Each piece is counted once, at its first inspection.</p>}
      {kpis && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Card 1: First Pass Yield (FPY) */}
          <div className="bg-white p-5 rounded-2xl border border-qa-border shadow-sm relative overflow-hidden">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">First pass yield</span>
              <span className={`pill ${yieldLevel(kpis.rates.firstPassYield).style}`}>{yieldLevel(kpis.rates.firstPassYield).label}</span>
            </div>
            <div className="flex items-baseline gap-2 mt-2">
              <span className="text-3xl font-black text-qa-navy tracking-tight">
                {percent(kpis.rates.firstPassYield)}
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
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Repair and rejection</span>
              <RotateCcw className="w-4 h-4 text-orange-500" />
            </div>
            <div className="flex items-baseline gap-4 mt-2">
              <div>
                <div className="text-2xl font-black text-orange-700 tracking-tight">
                  {percent(kpis.rates.reworkRate)}
                </div>
                <div className="text-[10px] text-slate-400 uppercase font-bold">Rework Rate</div>
              </div>
              <div className="border-l border-slate-200 pl-4">
                <div className="text-2xl font-black text-red-700 tracking-tight">
                  {percent(kpis.rates.rejectionRate)}
                </div>
                <div className="text-[10px] text-slate-400 uppercase font-bold">Rejected</div>
              </div>
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between">
              <span>Rework: <b>{kpis.inspections.total_rework_qty} pcs</b></span>
              <span>Scrap: <b>{kpis.inspections.total_rejected_qty} pcs</b></span>
            </div>
          </div>

          {/* Card 3: Defects */}
          <div className="bg-white p-5 rounded-2xl border border-qa-border shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Defects</span>
              <AlertTriangle className="w-4 h-4 text-amber-500" />
            </div>
            <div className="flex items-baseline gap-2 mt-2">
              <span className="text-3xl font-black text-qa-navy tracking-tight">
                {kpis.rates.defectRate ?? "No data"}
              </span>
              <span className="text-xs text-slate-400 font-medium">defects / 100 pcs</span>
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between">
              <span>Total Logged: <b>{kpis.rates.totalDefects} defects</b></span>
              <span>Open repairs now: <b>{kpis.rework.open_cases} cases</b></span>
            </div>
          </div>

          {/* Card 4: Dispatch Gate Fulfillment */}
          <div className="bg-white p-5 rounded-2xl border border-qa-border shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Dispatched, all time</span>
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
              <span>Cleared, not yet sent:</span>
              <span className="font-bold font-mono text-qa-accent">
                {kpis.dispatch.remaining_dispatch_qty} units
              </span>
            </div>
          </div>
        </div>
      )}

      {kpis && <dl className="stats"><div><dt>Average time for an inspection</dt><dd>{duration(kpis.times.inspectionHours)}</dd><small>{kpis.times.inspections ? `${kpis.times.inspections} submitted` : "None submitted"}</small></div>
        <div><dt>Average time for a repair</dt><dd>{duration(kpis.times.repairHours)}</dd><small>{kpis.times.repairs ? `${kpis.times.repairs} finished` : "None finished"}</small></div></dl>}

      {/* SECTION 2: STAGE-WISE COMPARISON MATRIX (PRD 14.2) */}
      <div className="bg-white rounded-2xl border border-qa-border p-5 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-sm font-bold text-qa-navy flex items-center gap-2">
              <Layers className="w-4 h-4 text-qa-accent" />
              <span>Results by stage</span>
            </h2>
            <p className="text-xs text-slate-500">
              Accepted includes pieces that passed after repair.
            </p>
          </div>

        </div>

        <div className="overflow-x-auto">
          <table data-mobile-cards="compact" className="w-full text-left text-xs">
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
                    <td data-label="Stage" className="px-4 py-3 font-bold text-slate-800 flex items-center gap-2">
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
                    </td>
                    <td data-label="Inspections" className="px-4 py-3 text-center font-bold text-slate-700">{sm.inspectionsCount}</td>
                    <td data-label="Inspected Pieces" className="px-4 py-3 text-center font-semibold text-slate-700">{sm.inspectedQty}</td>
                    <td data-label="Accepted" className="px-4 py-3 text-center font-bold text-emerald-700 bg-emerald-50/30">
                      {sm.acceptedQty}
                    </td>
                    <td data-label="Rework" className="px-4 py-3 text-center font-bold text-orange-700 bg-orange-50/30">
                      {sm.reworkQty}
                    </td>
                    <td data-label="Rejected" className="px-4 py-3 text-center font-bold text-red-700 bg-red-50/30">
                      {sm.rejectedQty}
                    </td>
                    <td data-label="First Pass Yield" className="px-4 py-3 text-center">
                      <span className={`pill ${yieldLevel(sm.fpy).style}`}>{percent(sm.fpy)}</span>
                    </td>
                    <td data-label="Rework %" className="px-4 py-3 text-center font-bold text-orange-700">{percent(sm.reworkRate)}</td>
                    <td data-label="Rejection %" className="px-4 py-3 text-center font-bold text-red-700">{percent(sm.rejectionRate)}</td>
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
                <span>Most common defects</span>
              </h2>
              <p className="text-xs text-slate-500">Defects found on finished inspections.</p>
            </div>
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
                    <span className="capitalize">{d.defect_category.replaceAll("_", " ")}</span>
                    <span className="font-mono text-qa-navy">{d.count} found</span>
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
                <span>Inspector workload</span>
              </h2>
              <p className="text-xs text-slate-500">Pieces checked includes reinspections. Rates use first inspections only.</p>
            </div>
          </div>

          {inspectorPerf.length === 0 ? (
            <div className="py-8 text-center text-slate-400 text-xs italic">
              No inspector activity records found.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table data-mobile-cards="compact" className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-qa-border text-slate-600 font-semibold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-3 py-2">Inspector</th>
                    <th className="px-3 py-2 text-center">Inspections</th>
                    <th className="px-3 py-2 text-center">Pieces checked</th>
                    <th className="px-3 py-2 text-center">Good first time</th>
                    <th className="px-3 py-2 text-center">Rework Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {inspectorPerf.map((insp) => (
                    <tr key={insp.id} className="hover:bg-slate-50/80 transition">
                      <td data-label="Inspector" className="px-3 py-2.5">
                        <div className="font-bold text-slate-800">{insp.fullName}</div>
                        <div className="text-[10px] text-slate-400 font-mono">{insp.email}</div>
                      </td>
                      <td data-label="Inspections" className="px-3 py-2.5 text-center font-bold text-slate-700">{insp.inspectionsCompleted}</td>
                      <td data-label="Pieces checked" className="px-3 py-2.5 text-center font-semibold text-slate-600">{insp.totalPiecesInspected}</td>
                      <td data-label="Good first time" className="px-3 py-2.5 text-center font-bold text-emerald-700">{percent(insp.passRate)}</td>
                      <td data-label="Rework Rate" className="px-3 py-2.5 text-center font-bold text-orange-700">{percent(insp.reworkRate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-qa-border p-5 shadow-sm">
        <h2 className="text-sm font-bold text-qa-navy mb-3">Products with the most defects</h2>
        {!productPerf.length ? <p className="hint">No finished inspections in this period.</p> : <div className="overflow-x-auto"><table data-mobile-cards="compact" className="w-full text-left text-xs">
          <thead><tr><th className="px-3 py-2">Product</th><th className="px-3 py-2 text-center">Inspections</th><th className="px-3 py-2 text-center">Pieces</th><th className="px-3 py-2 text-center">Defects</th><th className="px-3 py-2 text-center">Per 100 pieces</th><th className="px-3 py-2 text-center">Good first time</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{productPerf.map((p) => <tr key={p.id}><td data-label="Product" className="px-3 py-2.5"><button type="button" className="row-main" onClick={() => openRecord("product", p.id)}><ProductPhoto productId={p.id} name="" decorative size="sm"/><span><strong>{p.product_name}</strong><small>{p.sku}</small></span></button></td><td data-label="Inspections" className="px-3 py-2.5 text-center">{p.inspections_count}</td><td data-label="Pieces" className="px-3 py-2.5 text-center">{p.total_inspected_qty}</td>
            <td data-label="Defects" className="px-3 py-2.5 text-center">{p.defects_count}</td><td data-label="Per 100 pieces" className="px-3 py-2.5 text-center">{p.defectsPer100 ?? "No data"}</td><td data-label="Good first time" className="px-3 py-2.5 text-center">{percent(p.fpy)}</td></tr>)}</tbody></table></div>}
      </div>

      <div className="bg-white rounded-2xl border border-qa-border p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-qa-navy flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-qa-accent" />
              <span>Inspections</span>
            </h2>
            <p className="text-xs text-slate-500">
              {total > inspections.length ? `Showing the newest ${inspections.length} of ${total}. Export to get them all.` : `${total} found.`}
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
                aria-label="Search inspections"
                placeholder="Search product, SKU, order, sales order or inspection"
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-qa-accent/20"
              />
            </div>


            <select aria-label="Status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white font-medium text-slate-700"
            >
              <option value="ALL">All Statuses</option>
              <option value="submitted">Waiting for decision</option>
              <option value="approved">Approved</option>
              <option value="rework_required">Rework Required</option>
              <option value="rejected">Rejected</option>
              <option value="in_progress">In Progress</option>
            </select>
          </div>
        </div>

        {/* Inspections Table */}
        <div className="overflow-x-auto border border-slate-100 rounded-xl">
          <table data-mobile-cards="compact" className="w-full text-left text-xs">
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
                    <td data-label="Inspection #" className="px-4 py-3 font-mono font-bold text-qa-navy">
                      <Link href={`/qc/inspection/${insp.id}`} className="text-blue-700 underline">{insp.inspection_number}</Link>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {new Date(insp.created_at).toLocaleDateString()}
                      </div>
                    </td>
                    <td data-label="Stage" className="px-4 py-3">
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
                    <td data-label="Order & Product" className="px-4 py-3">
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
                    <td data-label="Inspected" className="px-4 py-3 text-center font-bold text-slate-700">{insp.inspected_quantity}</td>
                    <td data-label="Accepted" className="px-4 py-3 text-center font-bold text-emerald-700 bg-emerald-50/30">
                      {insp.accepted_quantity}
                    </td>
                    <td data-label="Rework" className="px-4 py-3 text-center font-bold text-orange-700 bg-orange-50/30">
                      {insp.rework_quantity}
                    </td>
                    <td data-label="Rejected" className="px-4 py-3 text-center font-bold text-red-700 bg-red-50/30">
                      {insp.rejected_quantity}
                    </td>
                    <td data-label="Status" className="px-4 py-3">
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
                        {insp.status.replaceAll("_", " ")}
                      </span>
                    </td>
                    <td data-label="Inspector" className="px-4 py-3 text-slate-600 font-medium">{insp.inspector_name}</td>
                    <td data-label="Clearance Ref" className="px-4 py-3 font-mono font-semibold text-qa-accent">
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
                <span>Quality summary, print preview</span>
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
            <div className="print-sheet mt-6 space-y-6 text-slate-800">
              {/* Certificate Header */}
              <div className="flex items-start justify-between border-b-2 border-qa-navy pb-4">
                <div>
                  <h1 className="text-2xl font-black text-qa-navy tracking-tight">
                    {companyName || user?.tenantName || "Enterprise"}
                  </h1>
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mt-0.5">
                    Quality summary: {PERIODS[dateRange].toLowerCase()}{stageFilter === "ALL" ? ", all stages" : `, ${stageFilter.replaceAll("_", " ")}`}
                  </p>
                </div>
                <div className="text-right text-xs font-mono">
                  <div className="text-slate-500">Date: {new Date().toLocaleDateString()}</div>
                </div>
              </div>

              {/* Watermark Notice */}
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-[11px] font-mono text-slate-600 flex items-center justify-between">
                <span>Watermark: <b>{watermarkText || "COMPANY-CONFIDENTIAL-QC"}</b></span>
              </div>

              {/* Executive Metrics Overview */}
              {kpis && (
                <div className="grid grid-cols-4 gap-3 text-center">
                  <div className="border border-slate-200 rounded-lg p-2.5">
                    <div className="text-[10px] uppercase font-bold text-slate-400">First Pass Yield</div>
                    <div className="text-xl font-black text-emerald-700 mt-0.5">{percent(kpis.rates.firstPassYield)}</div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-2.5">
                    <div className="text-[10px] uppercase font-bold text-slate-400">Pieces inspected</div>
                    <div className="text-xl font-black text-qa-navy mt-0.5">{kpis.inspections.total_inspected_qty}</div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-2.5">
                    <div className="text-[10px] uppercase font-bold text-slate-400">Sent for repair</div>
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
                        <td className="p-2 font-bold capitalize">{sm.stage.replaceAll("_", " ")} QC</td>
                        <td className="p-2 text-center">{sm.inspectionsCount}</td>
                        <td className="p-2 text-center text-emerald-700 font-bold">{sm.acceptedQty}</td>
                        <td className="p-2 text-center text-orange-700 font-bold">{sm.reworkQty}</td>
                        <td className="p-2 text-center text-red-700 font-bold">{sm.rejectedQty}</td>
                        <td className="p-2 text-center font-black">{percent(sm.fpy)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Legal Non-Repudiation Footer */}
              <div className="pt-6 border-t border-slate-200 text-[10px] text-slate-500 flex items-center justify-between">
                <div>
                  <p className="font-bold text-slate-700">How this was counted</p>
                  <p>Finished inspections only. Each piece is counted once, at its first inspection.</p>
                </div>
                <div className="text-right">
                  <p>Printed by: <b>{user?.fullName || "QA Operations"}</b></p>
                  <p>{new Date().toLocaleString()}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
