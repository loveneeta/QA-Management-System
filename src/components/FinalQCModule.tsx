"use client";

import { rememberFloor, usualFloor } from "@/lib/setup/floors";
import { InspectorPicker } from "@/components/InspectorPicker";
import { SignatureField } from "@/components/SignatureField";
import React, { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { BuyerInspections } from "@/components/BuyerInspections";
import { useSettled } from "@/lib/use-settled";
import { ShipmentPapers } from "@/components/ShipmentPapers";
import { hasPermission } from "@/lib/auth/roles";
import { SearchSelect } from "./SearchSelect";
import { describeLimits, LEVELS, type AcceptanceLevel, type AcceptancePlan } from "@/lib/qc/acceptance";
import { findLines, lineLabel, type OrderLine } from "@/lib/pickers";
import { ProductPhoto } from "./ProductPhoto";
import { useOpenNew } from "@/lib/use-open-new";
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
  packing?: { cartons?: { cartons: number; perCarton: number; grossKg?: number | null; size?: string | null }[]; vehicle?: string | null; driver?: string | null } | null;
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
  status: "draft" | "in_progress" | "submitted" | "completed" | "approved" | "rejected" | "rework_required";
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

type SamplingOffer = { ready: boolean; lotSize?: number; failures?: number; reason?: string | null; plans?: AcceptancePlan[] };

export function FinalQCModule({
  user,
  floors,
  showToast,
  onRefreshOrders,
}: {
  user: UserProfile | null;
  floors: FloorItem[];
  showToast: (type: "success" | "error", text: string) => void;
  onRefreshOrders?: () => void;
}) {
  const router = useRouter();
  const notify = (msg: string, type: "success" | "error" = "success") => showToast(type, msg);
  const [activeSubTab, setActiveSubTab] = useState<"clearances" | "inspections" | "shipments" | "buyer">("inspections");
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
  const [inspectionSearch, setInspectionSearch] = useState("");
  const [inspectionStatus, setInspectionStatus] = useState("all");
  const [inspectionLoadError, setInspectionLoadError] = useState("");
  const [selectedInspection, setSelectedInspection] = useState<FinalQCInspection | null>(null);
  const [newInspectionModalOpen, setNewInspectionModalOpen] = useState(false);
  const [newOrderLineId, setNewOrderLineId] = useState("");
  const [newFloorId, setNewFloorId] = useState("");
  const [newDepartmentId, setNewDepartmentId] = useState("");
  const [newSampleSize, setNewSampleSize] = useState<number>(10);
  const [creatingInspection, setCreatingInspection] = useState(false);

  // Manager Approval State
  const [approvalNotes, setApprovalNotes] = useState("");
  const [sampling, setSampling] = useState<SamplingOffer | null>(null);
  const [level, setLevel] = useState<AcceptanceLevel | null>(null);
  const [lotFinished, setLotFinished] = useState(false);
  const [correction, setCorrection] = useState("");
  useEffect(() => {
    setSampling(null); setLevel(null); setLotFinished(false); setCorrection("");
    if (!newOrderLineId) return;
    let live = true;
    fetch(`/api/qc/acceptance?orderItemId=${newOrderLineId}`, { cache: "no-store" }).then(async (r) => { if (!r.ok || !live) return; const offer = await r.json(); setSampling(offer); if (offer.lotSize) setNewSampleSize(Math.min(10000, offer.lotSize)); }).catch(() => {});
    return () => { live = false; };
  }, [newOrderLineId]);
  const chosenPlan = sampling?.plans?.find((p) => p.level === level) || null;
  const [foundLines, setFoundLines] = useState<Record<string, OrderLine>>({});
  const [heldLines, setHeldLines] = useState<Record<string, { name: string; reason: string }>>({});
  const [signPassword, setSignPassword] = useState("");
  const [signError, setSignError] = useState<string | null>(null);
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
    user?.roleId === "QA_MANAGER" ||
    user?.roleId === "QA_INSPECTOR";

  // The server searches too, so records older than the newest 300 can be found.
  const [more, setMore] = useState({ clearances: false, shipments: false, inspections: false });
  const clearanceSearch = useSettled(searchQuery), finalSearch = useSettled(inspectionSearch);

  const [newInspector, setNewInspector] = useState("");

  // Load Data
  const loadClearances = useCallback(async () => {
    try {
      const url = `/api/dispatch/clearances?${new URLSearchParams({ status: clearanceFilter, q: clearanceSearch })}`;
      const res = await fetch(url);
      const data = await res.json();
      if (data.success) {
        setClearances(data.clearances || []); setMore((m) => ({ ...m, clearances: !!data.hasMore }));
      }
    } catch (err) {
      console.error("Failed to load clearances:", err);
    }
  },[clearanceFilter, clearanceSearch]);

  const loadShipments = useCallback(async () => {
    try {
      const res = await fetch("/api/dispatch/shipments");
      const data = await res.json();
      if (data.success) {
        setShipments(data.shipments || []); setMore((m) => ({ ...m, shipments: !!data.hasMore }));
      }
    } catch (err) {
      console.error("Failed to load shipments:", err);
    }
  },[]);

  const loadFinalInspections = useCallback(async () => {
    try {
      const res = await fetch(`/api/qc/inspections?${new URLSearchParams({ stage: "final", q: finalSearch })}`);
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Could not load Final QC inspections.");
      setInspectionLoadError("");
      if (data.success) {
        setInspections(data.inspections || []); setMore((m) => ({ ...m, inspections: !!data.hasMore }));
      }
    } catch (err) {
      setInspectionLoadError(err instanceof Error ? err.message : "Could not load Final QC inspections.");
    }
  },[finalSearch]);

  const reloadAll = useCallback(async () => {
    setLoading(true);
    await Promise.all([loadClearances(), loadShipments(), loadFinalInspections()]);
    setLoading(false);
  },[loadClearances,loadShipments,loadFinalInspections]);

  useEffect(() => {
    reloadAll();
  }, [reloadAll]);
  // A scanned label opens this page already searching for its order.
  useEffect(() => { const q = new URLSearchParams(window.location.search).get("q"); if (q) { setSearchQuery(q); setInspectionSearch(q); } }, []);
  useEffect(() => {
    if (!newInspectionModalOpen) return;
    let live = true;
    fetch("/api/qc/lines", { cache: "no-store" }).then(async (r) => (r.ok ? r.json() : { lines: [] })).then((d) => {
      if (live) setHeldLines(Object.fromEntries(d.lines.filter((l: { process: { blocked: { final: string | null } } }) => l.process.blocked.final)
        .map((l: { id: string; order_number: string; product_name: string; process: { blocked: { final: string } } }) => [l.id, { name: `${l.order_number}, ${l.product_name}`, reason: l.process.blocked.final }])));
    }).catch(() => {});
    return () => { live = false; };
  }, [newInspectionModalOpen]);

  // Create Final QC Inspection
  const handleCreateInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOrderLineId) {
      notify("Please select a production order line", "error");
      return;
    }

    setCreatingInspection(true);
    try {
      const line = foundLines[newOrderLineId];
      if (!line) throw new Error("Select a valid production order line.");
      const res = await fetch("/api/qc/inspections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: line.order_id,
          orderItemId: newOrderLineId,
          stage: "final",
          inspectorId: newInspector || undefined,
          floorId: newFloorId || undefined,
          departmentId: newDepartmentId || undefined,
          ...(chosenPlan ? { acceptance: { level: chosenPlan.level, lotFinished, correction: correction.trim() || undefined } } : { inspectedQuantity: Number(newSampleSize) || 1 }),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to create Final QC inspection");
      }

      notify(newInspector ? `${data.inspection.inspection_number} is assigned. The inspector has been told.` : `${data.inspection.inspection_number} started.`, "success");
      setNewInspectionModalOpen(false);
      reloadAll();
      if (onRefreshOrders) onRefreshOrders();
      if (newInspector) return;
      router.push(`/qc/inspection/${data.inspection.id}`);
    } catch (err: any) {
      notify(err.message, "error");
    } finally {
      setCreatingInspection(false);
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
  const filteredInspections = inspections.filter(i => {
    const query=inspectionSearch.trim().toLowerCase();
    return (!query || [i.inspection_number,i.order_number,i.sku,i.product_name,i.inspector_name]
      .some(v=>(v||"").toLowerCase().includes(query))) &&
      (inspectionStatus==="all" || i.status===inspectionStatus);
  });
  const openNewInspection = () => {
    setNewOrderLineId("");setNewSampleSize(1);
    setNewFloorId(usualFloor(floors));setNewDepartmentId("");
    setNewInspectionModalOpen(true);
  };

  useOpenNew("new_final", openNewInspection);

  return (
    <div className="space-y-6">
      <header className="space-y-4 border border-qa-border bg-white p-4 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-blue-700">Quality workspace</p>
            <h1 className="text-2xl font-bold text-qa-navy">Final QC &amp; Dispatch</h1>
            <p className="text-sm text-slate-600">Inspect finished goods, review results and release accepted units.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={reloadAll} disabled={loading}
              className="inline-flex min-h-[44px] items-center gap-2 border border-qa-border bg-white px-4 py-2 text-sm font-semibold text-qa-navy disabled:opacity-50">
              <RefreshCw size={16} className={loading ? "animate-spin" : ""}/> Refresh
            </button>
            {canPerformQC && <button onClick={openNewInspection}
              className="inline-flex min-h-[44px] items-center gap-2 border border-blue-700 bg-blue-700 px-4 py-2 text-sm font-semibold text-white">
              <Plus size={18}/> New Final QC
            </button>}
          </div>
        </div>
        <nav aria-label="Final QC views" className="quality-tabs">
          {([
            ["inspections","Inspections",inspections.length],
            ["clearances","Dispatch clearances",clearances.length],
            ["shipments","Shipment records",shipments.length],
            ["buyer","Buyer inspections",null]
          ] as const).map(([key,title,count])=><button key={key} aria-current={activeSubTab===key ? "page" : undefined}
            onClick={()=>setActiveSubTab(key)}
            className={activeSubTab===key ? "selected" : ""}>
            {title} {count !== null && <span className="ml-1 text-xs font-normal">({count})</span>}
          </button>)}
        </nav>
      </header>

      {activeSubTab === "buyer" && <BuyerInspections/>}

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
              <p className="font-bold">Dispatch Eligibility Rule</p>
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
                <table data-mobile-cards className="w-full text-left text-xs">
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
                          <td data-label="Clearance Ref" className="px-4 py-3">
                            <div className="font-mono font-bold text-qa-navy flex items-center gap-1.5">
                              <ShieldCheck className="w-3.5 h-3.5 text-qa-accent" />
                              <span>{c.clearance_number}</span>
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                              QC Ref: {c.inspection_number}
                            </div>
                          </td>
                          <td data-label="Order & Product" className="px-4 py-3">
                            <ProductPhoto productId={c.product_id} name="" decorative size="sm"/><div className="font-bold text-slate-800">{c.product_name}</div>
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
                          <td data-label="Cleared Qty" className="px-4 py-3 text-center font-bold text-emerald-700 bg-emerald-50/40">
                            {c.cleared_quantity}
                          </td>
                          <td data-label="Dispatched" className="px-4 py-3 text-center font-bold text-blue-700 bg-blue-50/40">
                            {c.dispatched_quantity}
                          </td>
                          <td data-label="Remaining" className="px-4 py-3 text-center">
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
                          <td data-label="Verifications" className="px-4 py-3">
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
                          <td data-label="Status" className="px-4 py-3">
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
                          <td data-label="Approved By" className="px-4 py-3 text-slate-600">
                            <div className="font-medium">{c.approved_by_name}</div>
                            <div className="text-[10px] text-slate-400">
                              {new Date(c.cleared_at).toLocaleDateString()}
                            </div>
                          </td>
                          <td data-label="Actions" className="px-4 py-3 text-right">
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

      {more[activeSubTab as keyof typeof more] && <p className="hint">Showing the newest 300. Search to find older ones.</p>}

      {/* SUBTAB 2: FINAL QC INSPECTIONS WORKSPACE */}
      {activeSubTab === "inspections" && (
        <div className="space-y-5">
          {/* Header & Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-4">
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
                {inspections.filter((i) => i.status === "submitted").length}
              </div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-qa-border shadow-sm">
              <span className="text-[10px] uppercase font-bold text-red-600">Rejected / Hold</span>
              <div className="text-xl font-black text-red-700 mt-1">
                {inspections.filter((i) => i.status === "rejected").length}
              </div>
            </div>
          </div>

          <section className="space-y-3">
            <div className="flex flex-col gap-3 border border-qa-border bg-white p-4 sm:flex-row sm:items-end">
              <label className="block flex-1 space-y-1 text-sm font-semibold">
                Search inspections
                <input type="search" value={inspectionSearch} onChange={e=>setInspectionSearch(e.target.value)}
                  placeholder="Inspection, order, SKU or product"
                  className="block min-h-[44px] w-full border border-qa-border bg-white px-3 py-2 text-base font-normal"/>
              </label>
              <label className="block space-y-1 text-sm font-semibold">
                Status
                <select value={inspectionStatus} onChange={e=>setInspectionStatus(e.target.value)}
                  className="block min-h-[44px] w-full border border-qa-border bg-white px-3 py-2 text-base font-normal">
                  <option value="all">All statuses</option>
                  {["draft","in_progress","submitted","approved","rework_required","rejected"].map(s=>
                    <option key={s} value={s}>{s.replaceAll("_"," ")}</option>)}
                </select>
              </label>
            </div>
            {inspectionLoadError ? <div role="alert" className="border border-red-200 bg-red-50 p-4 text-red-800">
              <p>{inspectionLoadError}</p>
              <button onClick={reloadAll} className="mt-2 border border-red-300 bg-white px-3 py-2 text-sm font-semibold">Retry</button>
            </div> : loading ? <p role="status" className="p-4">Loading inspections…</p>
              : !filteredInspections.length ? <div className="space-y-2 border border-qa-border bg-white p-5">
                <h3 className="font-semibold">{inspections.length ? "No matching inspections" : "No Final QC inspections yet"}</h3>
                <p className="text-sm text-slate-600">{inspections.length ? "Change the search or status filter." :
                  "Start an inspection when the finished goods are ready."}</p>
                {!inspections.length && canPerformQC && <button onClick={openNewInspection}
                  className="min-h-[44px] bg-blue-700 px-4 py-2 text-sm font-semibold text-white">New Final QC</button>}
              </div> : <div className="overflow-x-auto border border-qa-border bg-white">
                <table data-mobile-cards className="w-full text-left text-sm">
                  <thead className="border-b border-qa-border bg-slate-50 text-xs uppercase text-slate-600">
                    <tr><th className="px-3 py-2">Inspection</th><th className="px-3 py-2">Order &amp; product</th>
                      <th className="px-3 py-2">Disposition</th><th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Actions</th></tr>
                  </thead>
                  <tbody className="divide-y divide-qa-border">
                    {filteredInspections.map(insp=><tr key={insp.id}>
                      <td data-label="Inspection" className="px-3 py-3 align-top">
                        <strong className="block text-blue-700">{insp.inspection_number}</strong>
                        <span className="text-xs text-slate-600">{insp.inspector_name || "Unassigned"} · {new Date(insp.created_at).toLocaleDateString()}</span>
                      </td>
                      <td data-label="Order & product" className="px-3 py-3 align-top">
                        <ProductPhoto productId={insp.product_id} name="" decorative size="sm"/><strong className="block text-qa-navy">{insp.product_name}</strong>
                        <span className="text-xs text-slate-600">{insp.order_number} · {insp.sku}</span>
                      </td>
                      <td data-label="Disposition" className="px-3 py-3 align-top font-mono text-xs">
                        <span className="text-slate-700">{insp.inspected_quantity} checked</span>
                        <span className="ml-2 text-emerald-700">{insp.accepted_quantity} A</span>
                        <span className="ml-2 text-amber-700">{insp.rework_quantity} R</span>
                        <span className="ml-2 text-red-700">{insp.rejected_quantity} X</span>
                      </td>
                      <td data-label="Status" className="px-3 py-3 align-top">
                        <span className="border border-qa-border bg-slate-50 px-2 py-1 text-xs font-semibold capitalize">{insp.status.replaceAll("_"," ")}</span>
                      </td>
                      <td data-label="Actions" className="px-3 py-3 align-top">
                        <div className="flex flex-wrap gap-2">
                          <Link href={"/qc/inspection/"+insp.id} className="inline-flex min-h-10 items-center bg-qa-navy px-3 py-2 text-xs font-semibold text-white">
                            {canPerformQC && ["draft","in_progress"].includes(insp.status) ? "Open checklist" : "View / review"}
                          </Link>
                          {canPerformQC && ["draft","in_progress"].includes(insp.status) && <button type="button"
                            onClick={()=>{setActiveInspectionForCamera(insp);setCameraModalOpen(true);}}
                            className="inline-flex min-h-10 items-center gap-1 border border-qa-border px-3 py-2 text-xs font-semibold">
                            <Camera size={15}/> Photo
                          </button>}
                        </div>
                      </td>
                    </tr>)}
                  </tbody>
                </table>
              </div>}
          </section>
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
                <table data-mobile-cards className="w-full text-left text-xs">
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
                        <td data-label="Shipment #" className="px-4 py-3 font-mono font-bold text-qa-navy min-w-[210px]">
                          <span className="flex items-center gap-1.5 whitespace-nowrap"><Truck className="w-3.5 h-3.5 text-blue-600" />{s.shipment_number}</span>
                          <ShipmentPapers shipment={s} canEdit={hasPermission(user?.roleId || "", "dispatch:ship")} onSaved={() => void loadShipments()}/>
                        </td>
                        <td data-label="Clearance Ref" className="px-4 py-3 font-mono font-semibold text-qa-accent">
                          {s.clearance_number}
                        </td>
                        <td data-label="Order & Product" className="px-4 py-3">
                          <div className="font-bold text-slate-800">{s.product_name}</div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                            <span className="font-mono text-qa-accent">{s.sku}</span>
                            <span>•</span>
                            <span>PO #{s.order_number}</span>
                          </div>
                        </td>
                        <td data-label="Quantity Dispatched" className="px-4 py-3 text-center font-bold text-blue-700 bg-blue-50/40 text-sm">
                          {s.quantity_shipped}
                        </td>
                        <td data-label="Carrier & Tracking" className="px-4 py-3">
                          <div className="font-bold text-slate-700">{s.carrier_name}</div>
                          {s.waybill_or_tracking ? (
                            <div className="text-[10px] font-mono text-slate-500">
                              Waybill: {s.waybill_or_tracking}
                            </div>
                          ) : (
                            <div className="text-[10px] text-slate-400 italic">No tracking</div>
                          )}
                        </td>
                        <td data-label="Destination" className="px-4 py-3 text-slate-600 max-w-xs truncate">
                          {s.destination_address || <span className="text-slate-400 italic">Factory Gate / Standard</span>}
                        </td>
                        <td data-label="Dispatched By" className="px-4 py-3 text-slate-600 font-medium">
                          {s.dispatched_by_name}
                        </td>
                        <td data-label="Date" className="px-4 py-3 text-slate-500 font-mono text-[11px]">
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4">
          <div role="dialog" aria-modal="true" aria-label="New Final QC inspection"
            className="max-h-[calc(100dvh-16px)] w-full max-w-lg overflow-y-auto border border-qa-border bg-white p-4 sm:p-6">
            <div className="flex items-center justify-between mb-4 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 text-qa-navy font-bold text-base">
                <PackageCheck className="w-5 h-5 text-qa-accent" />
                <span>New Final QC inspection</span>
              </div>
              <button
                onClick={() => setNewInspectionModalOpen(false)}
                aria-label="Close new inspection"
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateInspection} className="space-y-4">
              <SearchSelect label="Production order line" required value={newOrderLineId}
                placeholder="Search order, product or lot"
                onChange={value=>{setNewOrderLineId(value);if(foundLines[value])setNewSampleSize(Math.min(10000,foundLines[value].ordered_quantity));}}
                load={async query=>{const lines=(await findLines(query)).filter(l=>!l.process.blocked.final);
                  setFoundLines(known=>({...known,...Object.fromEntries(lines.map(l=>[l.id,l]))}));
                  return lines.map(l=>({value:l.id,label:lineLabel(l)}));}}/>
              {Object.keys(heldLines).length>0&&<details className="text-sm"><summary>{Object.keys(heldLines).length} {Object.keys(heldLines).length===1?"line is":"lines are"} not ready for Final QC</summary>
                <ul className="mt-2 space-y-1">{Object.entries(heldLines).map(([id,line])=><li key={id}><strong>{line.name}</strong>: {line.reason}</li>)}</ul></details>}
              {sampling?.ready && <fieldset className="sampling"><legend>How should this lot be checked?</legend>
                <label className={level === null ? "is-on" : undefined}><input type="radio" name="how" checked={level === null} onChange={() => setLevel(null)}/><span><strong>Check every piece</strong><small>Only the pieces you check can be dispatched.</small></span></label>
                {sampling.plans?.map((plan) => <label key={plan.level} className={level === plan.level ? "is-on" : undefined}><input type="radio" name="how" checked={level === plan.level} onChange={() => setLevel(plan.level)}/>
                  <span><strong>Check a sample, {LEVELS[plan.level].label.toLowerCase()} limits</strong><small>Check {plan.sample} of {plan.lotSize.toLocaleString("en-IN")} pieces. The whole lot passes with {describeLimits(plan.limits)} pieces.</small></span></label>)}
                {sampling.reason && <p className="hint">{sampling.reason}</p>}
                {!!sampling.failures && !sampling.reason && <p className="hint">The last sample of this lot failed, so only the strict limits are offered.</p>}
                {chosenPlan && <><label className="check-row"><input type="checkbox" required checked={lotFinished} onChange={(e) => setLotFinished(e.target.checked)}/>All {chosenPlan.lotSize.toLocaleString("en-IN")} pieces are finished, and I will pick the sample at random from the whole lot</label>
                  {!!sampling.failures && <label className="field">What was sorted or corrected?<textarea rows={2} required minLength={5} maxLength={1000} value={correction} onChange={(e) => setCorrection(e.target.value)}/></label>}</>}
              </fieldset>}
              <div className="grid gap-3 sm:grid-cols-2">
                <SearchSelect label="Floor location" value={newFloorId}
                  onChange={value=>{setNewFloorId(value);rememberFloor(value);setNewDepartmentId("");}}
                  options={floors.map(f=>({value:f.id,label:f.name+" ("+f.code+")"}))}/>
                {!chosenPlan && <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Pieces to check <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    min="1"
                    max={Math.min(10000,foundLines[newOrderLineId]?.ordered_quantity||10000)}
                    value={newSampleSize}
                    onChange={(e) => setNewSampleSize(parseInt(e.target.value) || 1)}
                    required
                    className="w-full text-xs border border-slate-300 rounded-lg p-2.5"
                  />
                </div>}
              </div>

              <SearchSelect label="Department" value={newDepartmentId} onChange={setNewDepartmentId}
                options={(floors.find(f=>f.id===newFloorId)?.departments||[]).map(d=>({value:d.id,label:d.name+" ("+d.code+")"}))}/>
              <InspectorPicker show={!!user?.isSuperAdmin || hasPermission(user?.roleId || "", "qc:create")} value={newInspector} onChange={setNewInspector}/>
              {/* PRD 8.3 Auto Injected Checkpoints Notice */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5 text-xs text-slate-600">
                <div className="font-bold text-slate-800 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-qa-accent" />
                  <span>Final QC Inspection Criteria</span>
                </div>
                <p>Use the product checklist and approved test procedures for this inspection. Record required photos before submitting for review.</p>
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
                  <span>Start inspection</span>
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

      {/* CAMERA EVIDENCE CAPTURE MODAL */}
      {cameraModalOpen && activeInspectionForCamera && (
        <CameraEvidenceModal
          isOpen={cameraModalOpen}
          onClose={() => {
            setCameraModalOpen(false);
            setActiveInspectionForCamera(null);
          }}
          inspectionId={activeInspectionForCamera.id}
          stage="final"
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
