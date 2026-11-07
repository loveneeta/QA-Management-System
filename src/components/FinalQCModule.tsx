"use client";

import React, { useState, useEffect } from "react";
import { CameraEvidenceModal } from "./CameraEvidenceModal";
import { EvidenceViewerModal, EvidenceItem } from "./EvidenceViewerModal";
import {
  Truck,
  PackageCheck,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Plus,
  RefreshCw,
  Search,
  Filter,
  Check,
  X,
  FileText,
  Camera,
  Lock,
  ChevronRight,
  Eye,
  Layers,
  Calendar,
  MapPin,
  UserCheck,
  Printer,
  AlertOctagon,
  Tag,
  Clock,
  Sparkles,
  Info,
  Sliders,
  Send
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

interface OrderItem {
  id: string;
  order_number: string;
  order_date: string;
  target_dispatch_date: string;
  priority: string;
  status: string;
  notes: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_code: string | null;
  item_count: number;
  total_quantity: number;
  items: {
    id: string;
    productId: string;
    productName: string;
    sku: string;
    orderedQuantity: number;
    batchNumber: string | null;
    status: string;
    finalQcClearedQuantity?: number;
    dispatchedQuantity?: number;
  }[];
  created_at: string;
}

interface FloorItem {
  id: string;
  name: string;
  code: string;
  departments?: { id: string; name: string; code: string }[];
}

export interface DispatchClearance {
  id: string;
  clearance_number: string;
  status: "eligible" | "partially_dispatched" | "dispatched" | "cancelled";
  cleared_quantity: number;
  dispatched_quantity: number;
  remaining_quantity: number;
  packaging_verified: boolean;
  labeling_verified: boolean;
  customer_requirements_verified: boolean;
  notes: string | null;
  cleared_at: string;
  updated_at: string;
  order_id: string;
  order_number: string;
  order_priority: string;
  order_item_id: string;
  batch_number: string | null;
  ordered_quantity: number;
  product_id: string;
  product_name: string;
  sku: string;
  finish: string | null;
  inspection_id: string;
  inspection_number: string;
  inspection_status: string;
  approved_by_name: string;
  customer_name: string | null;
  customer_code: string | null;
}

export interface DispatchShipment {
  id: string;
  shipment_number: string;
  clearance_id: string;
  waybill_or_tracking: string | null;
  carrier_name: string;
  quantity_shipped: number;
  destination_address: string | null;
  dispatched_at: string;
  notes: string | null;
  created_at: string;
  clearance_number: string;
  clearance_status: string;
  cleared_quantity: number;
  total_cleared_dispatched: number;
  order_id: string;
  order_number: string;
  product_id: string;
  product_name: string;
  sku: string;
  dispatched_by_name: string;
}

interface FinalQCInspection {
  id: string;
  inspection_number: string;
  stage: string;
  status: "draft" | "in_progress" | "completed" | "approved" | "rejected";
  inspected_quantity: number;
  accepted_quantity: number;
  rework_quantity: number;
  rejected_quantity: number;
  order_id: string;
  order_number: string;
  order_item_id: string;
  product_id: string;
  product_name: string;
  sku: string;
  batch_number: string | null;
  inspector_name: string;
  notes: string | null;
  created_at: string;
  tolerance_specs?: any[];
  items?: any[];
  defects?: any[];
}

export function FinalQCModule({
  user,
  orders,
  floors,
  showToast,
  onRefreshOrders,
}: {
  user: UserProfile | null;
  orders: OrderItem[];
  floors: FloorItem[];
  showToast: (type: "success" | "error", text: string) => void;
  onRefreshOrders?: () => void;
}) {
  const notify = (msg: string, type: "success" | "error" = "success") => showToast(type, msg);
  const [activeSubTab, setActiveSubTab] = useState<"clearances" | "inspections" | "shipments">("clearances");
  const [loading, setLoading] = useState(false);

  // Clearances State
  const [clearances, setClearances] = useState<DispatchClearance[]>([]);
  const [clearanceFilter, setClearanceFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  // Shipments State
  const [shipments, setShipments] = useState<DispatchShipment[]>([]);
  const [selectedClearanceForShipment, setSelectedClearanceForShipment] = useState<DispatchClearance | null>(null);
  const [shipmentModalOpen, setShipmentModalOpen] = useState(false);
  const [shipQuantity, setShipQuantity] = useState<number>(1);
  const [carrierName, setCarrierName] = useState("");
  const [waybill, setWaybill] = useState("");
  const [destinationAddress, setDestinationAddress] = useState("");
  const [shipmentNotes, setShipmentNotes] = useState("");
  const [submittingShipment, setSubmittingShipment] = useState(false);

  // Inspections State
  const [inspections, setInspections] = useState<FinalQCInspection[]>([]);
  const [selectedInspection, setSelectedInspection] = useState<FinalQCInspection | null>(null);
  const [newInspectionModalOpen, setNewInspectionModalOpen] = useState(false);
  const [newOrderLineId, setNewOrderLineId] = useState("");
  const [newFloorId, setNewFloorId] = useState(floors[0]?.id || "");
  const [newDepartmentId, setNewDepartmentId] = useState(floors[0]?.departments?.[0]?.id || "");
  const [newSampleSize, setNewSampleSize] = useState<number>(10);
  const [creatingInspection, setCreatingInspection] = useState(false);

  // Manager Approval State
  const [approvalModalOpen, setApprovalModalOpen] = useState(false);
  const [approvalNotes, setApprovalNotes] = useState("");
  const [approvalAction, setApprovalAction] = useState<"approve" | "reject">("approve");
  const [submittingApproval, setSubmittingApproval] = useState(false);

  // Camera & Evidence Modal State
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [evidenceViewerOpen, setEvidenceViewerOpen] = useState(false);
  const [activeEvidenceItem, setActiveEvidenceItem] = useState<any>(null);
  const [activeInspectionForCamera, setActiveInspectionForCamera] = useState<FinalQCInspection | null>(null);

  // Permissions
  const canClearDispatch =
    user?.isSuperAdmin || user?.roleId === "COMPANY_ADMIN" || user?.roleId === "QA_MANAGER";
  const canShipDispatch =
    user?.isSuperAdmin ||
    user?.roleId === "COMPANY_ADMIN" ||
    user?.roleId === "QA_MANAGER" ||
    user?.roleId === "PRODUCTION_SUPERVISOR";
  const canPerformQC =
    user?.isSuperAdmin ||
    user?.roleId === "COMPANY_ADMIN" ||
    user?.roleId === "QA_MANAGER" ||
    user?.roleId === "QA_INSPECTOR";

  // Load Data
  const loadClearances = async () => {
    try {
      const url = clearanceFilter !== "ALL" ? `/api/dispatch/clearances?status=${clearanceFilter}` : `/api/dispatch/clearances`;
      const res = await fetch(url);
      const data = await res.json();
      if (data.success) {
        setClearances(data.clearances || []);
      }
    } catch (err) {
      console.error("Failed to load clearances:", err);
    }
  };

  const loadShipments = async () => {
    try {
      const res = await fetch("/api/dispatch/shipments");
      const data = await res.json();
      if (data.success) {
        setShipments(data.shipments || []);
      }
    } catch (err) {
      console.error("Failed to load shipments:", err);
    }
  };

  const loadFinalInspections = async () => {
    try {
      const res = await fetch("/api/qc/inspections?stage=final");
      const data = await res.json();
      if (data.success) {
        setInspections(data.inspections || []);
      }
    } catch (err) {
      console.error("Failed to load final inspections:", err);
    }
  };

  const reloadAll = async () => {
    setLoading(true);
    await Promise.all([loadClearances(), loadShipments(), loadFinalInspections()]);
    setLoading(false);
  };

  useEffect(() => {
    reloadAll();
  }, [clearanceFilter]);

  // Create Final QC Inspection
  const handleCreateInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOrderLineId) {
      notify("Please select a production order line", "error");
      return;
    }

    setCreatingInspection(true);
    try {
      const res = await fetch("/api/qc/inspections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderLineId: newOrderLineId,
          stage: "final",
          floorId: newFloorId || undefined,
          departmentId: newDepartmentId || undefined,
          sampleSize: Number(newSampleSize) || 10,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to create Final QC inspection");
      }

      notify(`Final QC Inspection ${data.inspection.inspectionNumber} created successfully`, "success");
      setNewInspectionModalOpen(false);
      reloadAll();
      if (onRefreshOrders) onRefreshOrders();
    } catch (err: any) {
      notify(err.message, "error");
    } finally {
      setCreatingInspection(false);
    }
  };

  // Submit Manager Approval (generates Clearance)
  const handleApproveInspection = async () => {
    if (!selectedInspection) return;
    setSubmittingApproval(true);

    try {
      const res = await fetch(`/api/qc/inspections/${selectedInspection.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: approvalAction,
          notes: approvalNotes || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Failed to ${approvalAction} inspection`);
      }

      notify(
        data.clearance
          ? `Final QC approved! Dispatch Clearance ${data.clearance.clearanceNumber} created.`
          : `Inspection ${approvalAction}ed successfully.`,
        "success"
      );
      setApprovalModalOpen(false);
      setSelectedInspection(null);
      reloadAll();
      if (onRefreshOrders) onRefreshOrders();
    } catch (err: any) {
      notify(err.message, "error");
    } finally {
      setSubmittingApproval(false);
    }
  };

  // Submit Shipment Dispatch
  const handleCreateShipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClearanceForShipment) return;

    if (shipQuantity < 1) {
      notify("Shipped quantity must be at least 1", "error");
      return;
    }
    if (shipQuantity > selectedClearanceForShipment.remaining_quantity) {
      notify(
        `Quantity (${shipQuantity}) exceeds remaining eligible clearance (${selectedClearanceForShipment.remaining_quantity})`,
        "error"
      );
      return;
    }
    if (!carrierName.trim()) {
      notify("Please specify a carrier or transport method", "error");
      return;
    }

    setSubmittingShipment(true);
    try {
      const res = await fetch("/api/dispatch/shipments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clearanceId: selectedClearanceForShipment.id,
          quantityShipped: Number(shipQuantity),
          carrierName: carrierName.trim(),
          waybillOrTracking: waybill.trim() || undefined,
          destinationAddress: destinationAddress.trim() || undefined,
          notes: shipmentNotes.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to record shipment dispatch");
      }

      notify(
        `Shipment ${data.shipment.shipment_number} dispatched successfully! (${data.shipment.quantity_shipped} units)`,
        "success"
      );
      setShipmentModalOpen(false);
      setSelectedClearanceForShipment(null);
      setCarrierName("");
      setWaybill("");
      setDestinationAddress("");
      setShipmentNotes("");
      reloadAll();
      if (onRefreshOrders) onRefreshOrders();
    } catch (err: any) {
      notify(err.message, "error");
    } finally {
      setSubmittingShipment(false);
    }
  };

  // Filter clearances
  const filteredClearances = clearances.filter((c) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      c.clearance_number.toLowerCase().includes(q) ||
      c.order_number.toLowerCase().includes(q) ||
      c.sku.toLowerCase().includes(q) ||
      (c.customer_name && c.customer_name.toLowerCase().includes(q))
    );
  });

  return (
    <div className="space-y-6">
      {/* Top Banner / Milestone Header */}
      <div className="bg-gradient-to-r from-slate-900 via-qa-navy to-slate-900 border border-slate-700/60 rounded-2xl p-6 text-white shadow-xl relative overflow-hidden">
        <div className="absolute right-0 top-0 bottom-0 w-96 bg-gradient-to-l from-qa-accent/10 to-transparent pointer-events-none" />
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5 mb-2">
              <span className="px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1.5">
                <Truck className="w-3.5 h-3.5" />
                Phase 1 Execution Gate
              </span>
              <span className="text-xs text-slate-400 font-mono">Milestone 8 • Final QC & Dispatch</span>
            </div>
            <h1 className="text-2xl font-black tracking-tight text-white flex items-center gap-3">
              <span>Final QC & Quantity-Based Dispatch Clearance</span>
            </h1>
            <p className="text-slate-300 text-xs sm:text-sm mt-1 max-w-2xl">
              Strict PRD 8.4 quantity-based gate: only units physically inspected and cleared in Final QC are eligible for dispatch. Rejections and rework units remain locked from clearance.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={reloadAll}
              disabled={loading}
              className="px-3.5 py-2 bg-slate-800/80 hover:bg-slate-700 border border-slate-600/60 rounded-xl text-xs font-semibold text-slate-200 flex items-center gap-2 transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-qa-accent" : ""}`} />
              <span>Refresh</span>
            </button>

            {canPerformQC && (
              <button
                onClick={() => setNewInspectionModalOpen(true)}
                className="px-4 py-2 bg-gradient-to-r from-qa-accent to-blue-600 hover:from-blue-600 hover:to-qa-accent rounded-xl text-xs font-bold text-white shadow-lg shadow-qa-accent/25 flex items-center gap-2 transition"
              >
                <Plus className="w-4 h-4" />
                <span>New Final QC</span>
              </button>
            )}
          </div>
        </div>

        {/* Sub-tabs Navigation */}
        <div className="flex items-center gap-2 mt-6 pt-5 border-t border-slate-700/60 overflow-x-auto text-xs font-semibold">
          <button
            onClick={() => setActiveSubTab("clearances")}
            className={`px-4 py-2 rounded-lg flex items-center gap-2 transition whitespace-nowrap ${
              activeSubTab === "clearances"
                ? "bg-qa-accent text-white shadow"
                : "text-slate-300 hover:text-white hover:bg-slate-800/60"
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            <span>Dispatch Clearances</span>
            <span className="ml-1.5 px-2 py-0.2 rounded-full text-[10px] bg-slate-900/60 font-mono">
              {clearances.length}
            </span>
          </button>

          <button
            onClick={() => setActiveSubTab("inspections")}
            className={`px-4 py-2 rounded-lg flex items-center gap-2 transition whitespace-nowrap ${
              activeSubTab === "inspections"
                ? "bg-qa-accent text-white shadow"
                : "text-slate-300 hover:text-white hover:bg-slate-800/60"
            }`}
          >
            <PackageCheck className="w-4 h-4" />
            <span>Final QC Inspections</span>
            <span className="ml-1.5 px-2 py-0.2 rounded-full text-[10px] bg-slate-900/60 font-mono">
              {inspections.length}
            </span>
          </button>

          <button
            onClick={() => setActiveSubTab("shipments")}
            className={`px-4 py-2 rounded-lg flex items-center gap-2 transition whitespace-nowrap ${
              activeSubTab === "shipments"
                ? "bg-qa-accent text-white shadow"
                : "text-slate-300 hover:text-white hover:bg-slate-800/60"
            }`}
          >
            <Truck className="w-4 h-4" />
            <span>Shipment Records</span>
            <span className="ml-1.5 px-2 py-0.2 rounded-full text-[10px] bg-slate-900/60 font-mono">
              {shipments.length}
            </span>
          </button>
        </div>
      </div>

      {/* SUBTAB 1: DISPATCH CLEARANCES REGISTER */}
      {activeSubTab === "clearances" && (
        <div className="space-y-5">
          {/* Controls Bar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white p-4 rounded-xl border border-qa-border shadow-sm">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search clearances by number, PO#, SKU or customer..."
                className="w-full pl-9 pr-4 py-2 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-qa-accent/20 focus:border-qa-accent"
              />
            </div>

            <div className="flex items-center gap-2">
              <Filter className="w-3.5 h-3.5 text-slate-500" />
              <span className="text-xs font-semibold text-slate-600">Status:</span>
              <select
                value={clearanceFilter}
                onChange={(e) => setClearanceFilter(e.target.value)}
                className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-qa-accent/20"
              >
                <option value="ALL">All Statuses</option>
                <option value="eligible">Eligible (Available)</option>
                <option value="partially_dispatched">Partially Dispatched</option>
                <option value="dispatched">Fully Dispatched</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
          </div>

          {/* Quantity Gate Invariant Alert */}
          <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-xl flex items-start gap-3">
            <Info className="w-5 h-5 text-blue-600 flex-shrink-0 mt-0.5" />
            <div className="text-xs text-blue-900 space-y-1">
              <p className="font-bold">Quantity-Based Dispatch Eligibility Rule (PRD 8.4)</p>
              <p className="text-blue-800">
                Dispatch clearance is strictly calculated from Final QC <span className="font-semibold text-emerald-800">Accepted Quantity</span>. Units in rework or scrap rejection are permanently blocked from dispatch eligibility until reinspection and separate clearance. Dispatched quantity can never exceed cleared quantity.
              </p>
            </div>
          </div>

          {/* Clearances Table */}
          {filteredClearances.length === 0 ? (
            <div className="bg-white border border-qa-border rounded-xl p-12 text-center shadow-sm">
              <ShieldCheck className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <h3 className="text-sm font-bold text-slate-700">No Dispatch Clearances Found</h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">
                Clearances are automatically generated when a QA Manager or Company Admin approves a completed Final QC inspection.
              </p>
            </div>
          ) : (
            <div className="bg-white border border-qa-border rounded-xl shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-qa-border text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
                    <tr>
                      <th className="px-4 py-3">Clearance Ref</th>
                      <th className="px-4 py-3">Order & Product</th>
                      <th className="px-4 py-3 text-center">Cleared Qty</th>
                      <th className="px-4 py-3 text-center">Dispatched</th>
                      <th className="px-4 py-3 text-center">Remaining</th>
                      <th className="px-4 py-3">Verifications</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Approved By</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredClearances.map((c) => {
                      const isEligible = c.status === "eligible" || c.status === "partially_dispatched";
                      return (
                        <tr key={c.id} className="hover:bg-slate-50/80 transition">
                          <td className="px-4 py-3">
                            <div className="font-mono font-bold text-qa-navy flex items-center gap-1.5">
                              <ShieldCheck className="w-3.5 h-3.5 text-qa-accent" />
                              <span>{c.clearance_number}</span>
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                              QC Ref: {c.inspection_number}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-bold text-slate-800">{c.product_name}</div>
                            <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                              <span className="font-mono font-semibold text-qa-accent">{c.sku}</span>
                              <span>•</span>
                              <span>PO #{c.order_number}</span>
                              {c.customer_name && (
                                <>
                                  <span>•</span>
                                  <span className="text-slate-600">{c.customer_name}</span>
                                </>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-center font-bold text-emerald-700 bg-emerald-50/40">
                            {c.cleared_quantity}
                          </td>
                          <td className="px-4 py-3 text-center font-bold text-blue-700 bg-blue-50/40">
                            {c.dispatched_quantity}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <span
                              className={`inline-block px-2 py-0.5 rounded font-mono font-extrabold ${
                                c.remaining_quantity > 0
                                  ? "bg-amber-100 text-amber-900"
                                  : "bg-slate-100 text-slate-400"
                              }`}
                            >
                              {c.remaining_quantity}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-col gap-1 text-[10px]">
                              <span
                                className={`inline-flex items-center gap-1 ${
                                  c.packaging_verified ? "text-emerald-700 font-semibold" : "text-slate-400"
                                }`}
                              >
                                {c.packaging_verified ? <Check className="w-3 h-3 text-emerald-600" /> : <X className="w-3 h-3" />}
                                Packaging Validated
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 ${
                                  c.labeling_verified ? "text-emerald-700 font-semibold" : "text-slate-400"
                                }`}
                              >
                                {c.labeling_verified ? <Check className="w-3 h-3 text-emerald-600" /> : <X className="w-3 h-3" />}
                                Barcode / Shipping Marks
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                                c.status === "eligible"
                                  ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                                  : c.status === "partially_dispatched"
                                  ? "bg-blue-100 text-blue-800 border border-blue-300"
                                  : c.status === "dispatched"
                                  ? "bg-purple-100 text-purple-800 border border-purple-300"
                                  : "bg-slate-100 text-slate-700"
                              }`}
                            >
                              {c.status.replace("_", " ")}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-600">
                            <div className="font-medium">{c.approved_by_name}</div>
                            <div className="text-[10px] text-slate-400">
                              {new Date(c.cleared_at).toLocaleDateString()}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right">
                            {canShipDispatch && isEligible && c.remaining_quantity > 0 ? (
                              <button
                                onClick={() => {
                                  setSelectedClearanceForShipment(c);
                                  setShipQuantity(c.remaining_quantity);
                                  setShipmentModalOpen(true);
                                }}
                                className="px-3 py-1.5 bg-qa-navy hover:bg-qa-blue text-white rounded-lg text-xs font-bold shadow-sm inline-flex items-center gap-1.5 transition"
                              >
                                <Truck className="w-3.5 h-3.5 text-qa-accent" />
                                <span>Ship</span>
                              </button>
                            ) : (
                              <span className="text-slate-400 text-[11px] italic">
                                {c.remaining_quantity === 0 ? "Complete" : "Locked"}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 2: FINAL QC INSPECTIONS WORKSPACE */}
      {activeSubTab === "inspections" && (
        <div className="space-y-5">
          {/* Header & Stats */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="bg-white p-4 rounded-xl border border-qa-border shadow-sm">
              <span className="text-[10px] uppercase font-bold text-slate-400">Total Final QC</span>
              <div className="text-xl font-black text-qa-navy mt-1">{inspections.length}</div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-qa-border shadow-sm">
              <span className="text-[10px] uppercase font-bold text-emerald-600">Approved & Cleared</span>
              <div className="text-xl font-black text-emerald-700 mt-1">
                {inspections.filter((i) => i.status === "approved").length}
              </div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-qa-border shadow-sm">
              <span className="text-[10px] uppercase font-bold text-amber-600">Pending Review</span>
              <div className="text-xl font-black text-amber-700 mt-1">
                {inspections.filter((i) => i.status === "completed" || i.status === "in_progress").length}
              </div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-qa-border shadow-sm">
              <span className="text-[10px] uppercase font-bold text-red-600">Rejected / Hold</span>
              <div className="text-xl font-black text-red-700 mt-1">
                {inspections.filter((i) => i.status === "rejected").length}
              </div>
            </div>
          </div>

          {/* Inspections List */}
          {inspections.length === 0 ? (
            <div className="bg-white border border-qa-border rounded-xl p-12 text-center shadow-sm">
              <PackageCheck className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <h3 className="text-sm font-bold text-slate-700">No Final QC Inspections Active</h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">
                Create a Final QC inspection for an order line once manufacturing, assembly, and finishing are completed.
              </p>
              {canPerformQC && (
                <button
                  onClick={() => setNewInspectionModalOpen(true)}
                  className="mt-4 px-4 py-2 bg-qa-accent text-white rounded-lg text-xs font-bold hover:bg-blue-600 transition"
                >
                  Create Final QC
                </button>
              )}
            </div>
          ) : (
            <div className="bg-white border border-qa-border rounded-xl shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-qa-border text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
                    <tr>
                      <th className="px-4 py-3">Inspection #</th>
                      <th className="px-4 py-3">Order & Product</th>
                      <th className="px-4 py-3 text-center">Sample Size</th>
                      <th className="px-4 py-3 text-center">Accepted</th>
                      <th className="px-4 py-3 text-center">Rework</th>
                      <th className="px-4 py-3 text-center">Rejected</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Inspector</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {inspections.map((insp) => {
                      const canApprove =
                        canClearDispatch && (insp.status === "completed" || insp.status === "in_progress");
                      return (
                        <tr key={insp.id} className="hover:bg-slate-50/80 transition">
                          <td className="px-4 py-3">
                            <div className="font-mono font-bold text-qa-navy flex items-center gap-1.5">
                              <PackageCheck className="w-3.5 h-3.5 text-qa-accent" />
                              <span>{insp.inspection_number}</span>
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                              {new Date(insp.created_at).toLocaleDateString()}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-bold text-slate-800">{insp.product_name}</div>
                            <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                              <span className="font-mono font-semibold text-qa-accent">{insp.sku}</span>
                              <span>•</span>
                              <span>PO #{insp.order_number}</span>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-center font-bold text-slate-700">
                            {insp.inspected_quantity}
                          </td>
                          <td className="px-4 py-3 text-center font-bold text-emerald-700 bg-emerald-50/40">
                            {insp.accepted_quantity}
                          </td>
                          <td className="px-4 py-3 text-center font-bold text-orange-700 bg-orange-50/40">
                            {insp.rework_quantity}
                          </td>
                          <td className="px-4 py-3 text-center font-bold text-red-700 bg-red-50/40">
                            {insp.rejected_quantity}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                                insp.status === "approved"
                                  ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                                  : insp.status === "completed"
                                  ? "bg-blue-100 text-blue-800 border border-blue-300"
                                  : insp.status === "in_progress"
                                  ? "bg-amber-100 text-amber-800 border border-amber-300"
                                  : insp.status === "rejected"
                                  ? "bg-red-100 text-red-800 border border-red-300"
                                  : "bg-slate-100 text-slate-700"
                              }`}
                            >
                              {insp.status.replace("_", " ")}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-600">
                            <div className="font-medium">{insp.inspector_name}</div>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="flex items-center justify-end gap-2">
                              {/* Camera Evidence Button */}
                              <button
                                onClick={() => {
                                  setActiveInspectionForCamera(insp);
                                  setCameraModalOpen(true);
                                }}
                                title="Capture Final QC Evidence"
                                className="p-1.5 text-slate-500 hover:text-qa-accent hover:bg-slate-100 rounded-lg transition"
                              >
                                <Camera className="w-4 h-4" />
                              </button>

                              {/* Manager Clearance Gate Approval */}
                              {canApprove && (
                                <button
                                  onClick={() => {
                                    setSelectedInspection(insp);
                                    setApprovalAction("approve");
                                    setApprovalModalOpen(true);
                                  }}
                                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[11px] font-bold shadow-sm inline-flex items-center gap-1 transition"
                                >
                                  <ShieldCheck className="w-3 h-3" />
                                  <span>Clear Dispatch</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 3: DISPATCH SHIPMENT RECORDS */}
      {activeSubTab === "shipments" && (
        <div className="space-y-5">
          <div className="flex items-center justify-between bg-white p-4 rounded-xl border border-qa-border shadow-sm">
            <div>
              <h2 className="text-sm font-bold text-slate-800">Physical Dispatches Log</h2>
              <p className="text-xs text-slate-500">
                Audited record of quantities released from factory floor against authorized Final QC clearances.
              </p>
            </div>
            <div className="text-xs font-bold text-slate-600 bg-slate-100 px-3 py-1.5 rounded-lg font-mono">
              Total Shipments: {shipments.length}
            </div>
          </div>

          {shipments.length === 0 ? (
            <div className="bg-white border border-qa-border rounded-xl p-12 text-center shadow-sm">
              <Truck className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <h3 className="text-sm font-bold text-slate-700">No Shipments Logged Yet</h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">
                Once an authorized clearance has available quantity, click &quot;Ship&quot; in the Clearances tab to record the dispatch details.
              </p>
            </div>
          ) : (
            <div className="bg-white border border-qa-border rounded-xl shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-qa-border text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
                    <tr>
                      <th className="px-4 py-3">Shipment #</th>
                      <th className="px-4 py-3">Clearance Ref</th>
                      <th className="px-4 py-3">Order & Product</th>
                      <th className="px-4 py-3 text-center">Quantity Dispatched</th>
                      <th className="px-4 py-3">Carrier & Tracking</th>
                      <th className="px-4 py-3">Destination</th>
                      <th className="px-4 py-3">Dispatched By</th>
                      <th className="px-4 py-3">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {shipments.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/80 transition">
                        <td className="px-4 py-3 font-mono font-bold text-qa-navy flex items-center gap-1.5">
                          <Truck className="w-3.5 h-3.5 text-blue-600" />
                          <span>{s.shipment_number}</span>
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-qa-accent">
                          {s.clearance_number}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-800">{s.product_name}</div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                            <span className="font-mono text-qa-accent">{s.sku}</span>
                            <span>•</span>
                            <span>PO #{s.order_number}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-center font-bold text-blue-700 bg-blue-50/40 text-sm">
                          {s.quantity_shipped}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-700">{s.carrier_name}</div>
                          {s.waybill_or_tracking ? (
                            <div className="text-[10px] font-mono text-slate-500">
                              Waybill: {s.waybill_or_tracking}
                            </div>
                          ) : (
                            <div className="text-[10px] text-slate-400 italic">No tracking</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-600 max-w-xs truncate">
                          {s.destination_address || <span className="text-slate-400 italic">Factory Gate / Standard</span>}
                        </td>
                        <td className="px-4 py-3 text-slate-600 font-medium">
                          {s.dispatched_by_name}
                        </td>
                        <td className="px-4 py-3 text-slate-500 font-mono text-[11px]">
                          {new Date(s.dispatched_at).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MODAL 1: NEW FINAL QC INSPECTION */}
      {newInspectionModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between mb-4 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 text-qa-navy font-bold text-base">
                <PackageCheck className="w-5 h-5 text-qa-accent" />
                <span>Initialize Final QC Inspection</span>
              </div>
              <button
                onClick={() => setNewInspectionModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateInspection} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Production Order Line <span className="text-red-500">*</span>
                </label>
                <select
                  value={newOrderLineId}
                  onChange={(e) => {
                    setNewOrderLineId(e.target.value);
                    // auto sample size to line quantity
                    const selected = orders
                      .flatMap((o) => o.items)
                      .find((i) => i.id === e.target.value);
                    if (selected) {
                      setNewSampleSize(selected.orderedQuantity);
                    }
                  }}
                  required
                  className="w-full text-xs border border-slate-300 rounded-lg p-2.5 bg-white focus:outline-none focus:ring-2 focus:ring-qa-accent/20"
                >
                  <option value="">Select order line...</option>
                  {orders.map((o) => (
                    <optgroup key={o.id} label={`PO #${o.order_number} (${o.customer_name || "General"})`}>
                      {o.items.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.productName} ({i.sku}) — Qty: {i.orderedQuantity} [Status: {i.status}]
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Floor Location</label>
                  <select
                    value={newFloorId}
                    onChange={(e) => setNewFloorId(e.target.value)}
                    className="w-full text-xs border border-slate-300 rounded-lg p-2.5 bg-white"
                  >
                    {floors.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name} ({f.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Sample Size (Units) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={newSampleSize}
                    onChange={(e) => setNewSampleSize(parseInt(e.target.value) || 1)}
                    required
                    className="w-full text-xs border border-slate-300 rounded-lg p-2.5"
                  />
                </div>
              </div>

              {/* PRD 8.3 Auto Injected Checkpoints Notice */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5 text-xs text-slate-600">
                <div className="font-bold text-slate-800 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-qa-accent" />
                  <span>Standard PRD 8.3 Final QC Protocols</span>
                </div>
                <ul className="text-[11px] list-disc list-inside space-y-0.5 text-slate-600">
                  <li>Surface finish, sheen level & color uniformity</li>
                  <li>Joinery & dimensional tolerances (±2.0mm)</li>
                  <li>Hardware stability, level & wobble-free seating</li>
                  <li>Drop-test approved packaging & corner protection</li>
                  <li>Legible barcode shipping labels & PO markings</li>
                </ul>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setNewInspectionModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 text-slate-700 rounded-lg text-xs font-bold hover:bg-slate-50 transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingInspection}
                  className="px-5 py-2 bg-qa-accent text-white rounded-lg text-xs font-bold hover:bg-blue-600 shadow-md transition disabled:opacity-50 flex items-center gap-1.5"
                >
                  {creatingInspection && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>Generate Inspection</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: SHIPMENT DISPATCH LOGGER */}
      {shipmentModalOpen && selectedClearanceForShipment && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between mb-4 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 text-qa-navy font-bold text-base">
                <Truck className="w-5 h-5 text-qa-accent" />
                <span>Log Dispatch Shipment</span>
              </div>
              <button
                onClick={() => setShipmentModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateShipment} className="space-y-4">
              {/* Clearance Summary Box */}
              <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-qa-navy">
                    Clearance: {selectedClearanceForShipment.clearance_number}
                  </span>
                  <span className="font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded text-[10px]">
                    Remaining Eligible: {selectedClearanceForShipment.remaining_quantity}
                  </span>
                </div>
                <div className="text-slate-700">
                  <span className="font-semibold">{selectedClearanceForShipment.product_name}</span> (
                  {selectedClearanceForShipment.sku}) • PO #{selectedClearanceForShipment.order_number}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Quantity to Ship <span className="text-red-500">*</span>
                </label>
                <input
                  type="number"
                  min="1"
                  max={selectedClearanceForShipment.remaining_quantity}
                  value={shipQuantity}
                  onChange={(e) => setShipQuantity(parseInt(e.target.value) || 1)}
                  required
                  className="w-full text-xs border border-slate-300 rounded-lg p-2.5 font-bold text-blue-700 text-base"
                />
                <span className="text-[10px] text-slate-500">
                  Cannot exceed cleared remaining ({selectedClearanceForShipment.remaining_quantity} units).
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Carrier Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={carrierName}
                    onChange={(e) => setCarrierName(e.target.value)}
                    placeholder="e.g. Blue Dart / FedEx / Freight Fleet"
                    required
                    className="w-full text-xs border border-slate-300 rounded-lg p-2.5"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Waybill / Tracking #</label>
                  <input
                    type="text"
                    value={waybill}
                    onChange={(e) => setWaybill(e.target.value)}
                    placeholder="e.g. WB-9874128"
                    className="w-full text-xs border border-slate-300 rounded-lg p-2.5 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Destination Address / Port</label>
                <input
                  type="text"
                  value={destinationAddress}
                  onChange={(e) => setDestinationAddress(e.target.value)}
                  placeholder="e.g. Mumbai Port Warehouse / Retail Outlet #4"
                  className="w-full text-xs border border-slate-300 rounded-lg p-2.5"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Dispatch Notes</label>
                <textarea
                  value={shipmentNotes}
                  onChange={(e) => setShipmentNotes(e.target.value)}
                  rows={2}
                  placeholder="Additional dispatch notes, seal numbers, or gate pass references..."
                  className="w-full text-xs border border-slate-300 rounded-lg p-2.5"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShipmentModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 text-slate-700 rounded-lg text-xs font-bold hover:bg-slate-50 transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingShipment}
                  className="px-5 py-2 bg-qa-navy hover:bg-qa-blue text-white rounded-lg text-xs font-bold shadow-md transition disabled:opacity-50 flex items-center gap-1.5"
                >
                  {submittingShipment && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>Confirm Dispatch Release</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: QA MANAGER CLEARANCE GATE APPROVAL */}
      {approvalModalOpen && selectedInspection && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between mb-4 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 text-qa-navy font-bold text-base">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                <span>QA Manager Clearance Authorization</span>
              </div>
              <button
                onClick={() => setApprovalModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-qa-navy">
                    Inspection: {selectedInspection.inspection_number}
                  </span>
                  <span className="font-mono text-slate-500">PO #{selectedInspection.order_number}</span>
                </div>
                <div className="text-slate-800 font-bold">{selectedInspection.product_name}</div>
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 text-center font-bold">
                  <div className="bg-emerald-50 text-emerald-800 p-1.5 rounded">
                    Accepted: {selectedInspection.accepted_quantity}
                  </div>
                  <div className="bg-orange-50 text-orange-800 p-1.5 rounded">
                    Rework: {selectedInspection.rework_quantity}
                  </div>
                  <div className="bg-red-50 text-red-800 p-1.5 rounded">
                    Rejected: {selectedInspection.rejected_quantity}
                  </div>
                </div>
              </div>

              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 space-y-1">
                <p className="font-bold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                  <span>Eligible Quantity to be Cleared: {selectedInspection.accepted_quantity} units</span>
                </p>
                <p className="text-[11px] text-emerald-800">
                  Authorizing will generate an official Dispatch Clearance certificate (`DSP-YYYY-XXXX`) and mark this order item as ready for physical dispatch release.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Approval Notes / Certificate Memo</label>
                <textarea
                  value={approvalNotes}
                  onChange={(e) => setApprovalNotes(e.target.value)}
                  rows={3}
                  placeholder="e.g. All packaging drop-tests and barcode checks passed with zero deviation. Cleared for dispatch."
                  className="w-full text-xs border border-slate-300 rounded-lg p-2.5"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setApprovalModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 text-slate-700 rounded-lg text-xs font-bold hover:bg-slate-50 transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleApproveInspection}
                  disabled={submittingApproval}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-md transition disabled:opacity-50 flex items-center gap-1.5"
                >
                  {submittingApproval && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>Authorize & Issue Clearance</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CAMERA EVIDENCE CAPTURE MODAL */}
      {cameraModalOpen && activeInspectionForCamera && (
        <CameraEvidenceModal
          isOpen={cameraModalOpen}
          onClose={() => {
            setCameraModalOpen(false);
            setActiveInspectionForCamera(null);
          }}
          inspectionId={activeInspectionForCamera.id}
          orderNumber={activeInspectionForCamera.order_number}
          sku={activeInspectionForCamera.sku}
          productName={activeInspectionForCamera.product_name}
          companyName={user?.tenantName || "QA Organization"}
          companyWatermark={user?.tenantName || "FINAL QC & PACKAGING"}
          inspectionNumber={activeInspectionForCamera.inspection_number}
          inspectorName={activeInspectionForCamera.inspector_name || user?.fullName || "QA Inspector"}
          evidenceType="inspection_photo"
          showToast={showToast}
          onEvidenceUploaded={async () => {
            notify("Final QC photographic evidence captured and sealed with watermark.", "success");
            setCameraModalOpen(false);
            await reloadAll();
          }}
        />
      )}

      {/* EVIDENCE VIEWER MODAL */}
      {evidenceViewerOpen && activeEvidenceItem && (
        <EvidenceViewerModal
          evidence={activeEvidenceItem}
          onClose={() => {
            setEvidenceViewerOpen(false);
            setActiveEvidenceItem(null);
          }}
          canViewOriginal={canClearDispatch}
        />
      )}
    </div>
  );
}
