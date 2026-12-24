"use client";

import React, { useState, useEffect } from "react";
import { hasPermission } from "@/lib/auth/roles";
import { SearchSelect } from "./SearchSelect";
import { useDefectTypes } from "@/lib/quality/useDefectTypes";
import { CameraEvidenceModal } from "./CameraEvidenceModal";
import { EvidenceViewerModal, EvidenceItem } from "./EvidenceViewerModal";
import {
  Camera,
  ClipboardCheck,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Plus,
  RefreshCw,
  Search,
  Filter,
  Check,
  X,
  FileCode,
  AlertOctagon,
  ChevronRight,
  ShieldCheck,
  ShieldAlert,
  Sliders,
  Layers,
  ArrowRight,
  Info,
  MapPin,
  Tag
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
  }[];
  created_at: string;
}

interface FloorItem {
  id: string;
  name: string;
  code: string;
  departments?: { id: string; name: string; code: string }[];
}

interface InspectionSummary {
  id: string;
  stage: string;
  inspection_number: string;
  status: string;
  inspected_quantity: number;
  accepted_quantity: number;
  rework_quantity: number;
  rejected_quantity: number;
  submitted_at: string | null;
  approved_at: string | null;
  created_at: string;
  order_id: string;
  order_number: string;
  order_item_id: string;
  batch_number: string | null;
  ordered_quantity: number;
  product_id: string;
  product_name: string;
  sku: string;
  tolerance_mm: number | string | null;
  drawing_number: string | null;
  drawing_version: string | null;
  inspector_name: string | null;
  approved_by_name: string | null;
  floor_name: string | null;
  floor_code: string | null;
  defect_count: number;
}

interface InspectionItemDetail {
  verified_at?: string|null;
  reviewed?: boolean;
  id: string;
  piece_number: number;
  item_name: string;
  item_type: string;
  result: "pass" | "fail" | "na";
  measured_value: number | null;
  nominal_value: number | null;
  tolerance_mm: number | null;
  unit: string | null;
  remarks: string | null;
}

interface DefectDetail {
  id?: string;
  piece_number: number;
  defect_code: string;
  defect_category: string;
  severity: "minor" | "major" | "critical";
  description: string;
  action_recommended: "rework" | "scrap_reject" | "concession";
  cad_x: number | null;
  cad_y: number | null;
}

interface FullInspectionDetail extends InspectionSummary {
  material?: string;
  finish?: string;
  length_mm?: number;
  width_mm?: number;
  height_mm?: number;
  drawing_id?: string;
  drawing_title?: string;
  drawing_url?: string;
  drawing_checksum?: string;
  inspector_id?: string;
  inspector_email?: string;
  approved_by_id?: string;
  notes?: string;
  items: InspectionItemDetail[];
  defects: DefectDetail[];
}

export function InlineQCModule({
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
  onRefreshOrders: () => Promise<void>;
}) {
  const defectTypes = useDefectTypes();
  const [inspections, setInspections] = useState<InspectionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [stageFilter, setStageFilter] = useState("ALL");

  // Create Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createStage, setCreateStage] = useState<"inline" | "raw_material" | "component" | "white_goods">("inline");
  const [selectedOrderId, setSelectedOrderId] = useState("");
  const [selectedOrderItemId, setSelectedOrderItemId] = useState("");
  const [selectedFloorId, setSelectedFloorId] = useState("");
  const [selectedDeptId, setSelectedDeptId] = useState("");
  const [createNotes, setCreateNotes] = useState("");
  const [sampleQuantity, setSampleQuantity] = useState("");
  const [creating, setCreating] = useState(false);

  // Active Inspection Workspace Modal
  const [activeInspection, setActiveInspection] = useState<FullInspectionDetail | null>(null);
  const [loadingInspection, setLoadingInspection] = useState(false);
  const [activePiece, setActivePiece] = useState<number>(1);
  const [localItems, setLocalItems] = useState<InspectionItemDetail[]>([]);
  const [localDefects, setLocalDefects] = useState<DefectDetail[]>([]);
  const [acceptedQty, setAcceptedQty] = useState<number>(5);
  const [reworkQty, setReworkQty] = useState<number>(0);
  const [rejectedQty, setRejectedQty] = useState<number>(0);
  const [savingProtocol, setSavingProtocol] = useState(false);

  // Evidence State (M5)
  const [evidenceList, setEvidenceList] = useState<EvidenceItem[]>([]);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [cameraPieceNumber, setCameraPieceNumber] = useState<number>(1);
  const [cameraDefectId, setCameraDefectId] = useState<string | null>(null);
  const [cameraDefectCode, setCameraDefectCode] = useState<string | null>(null);
  const [viewingEvidence, setViewingEvidence] = useState<EvidenceItem | null>(null);

  const fetchEvidence = async (inspId: string) => {
    try {
      const res = await fetch(`/api/qc/evidence?inspectionId=${inspId}`);
      if (res.ok) {
        const data = await res.json();
        setEvidenceList(data.evidence || []);
      }
    } catch {
      console.error("Failed to load evidence");
    }
  };

  // Pin Defect Sub-Modal
  const [showAddDefect, setShowAddDefect] = useState(false);
  const [defectCode, setDefectCode] = useState("SURF-01");
  const [defectCategory, setDefectCategory] = useState("Surface Finish");
  const [defectSeverity, setDefectSeverity] = useState<"minor" | "major" | "critical">("minor");
  const [defectAction, setDefectAction] = useState<"rework" | "scrap_reject" | "concession">("rework");
  const [defectDesc, setDefectDesc] = useState("Minor tear-out along bevel edge");
  const [pinX, setPinX] = useState<number | null>(50);
  const [pinY, setPinY] = useState<number | null>(40);

  // QA Manager Approval Modal
  const [showApprovalModal, setShowApprovalModal] = useState(false);
  const [targetInspectionForApproval, setTargetInspectionForApproval] = useState<InspectionSummary | null>(null);
  const [approvalDecision, setApprovalDecision] = useState<"approved" | "rework_required" | "rejected">("approved");
  const [approvalNotes, setApprovalNotes] = useState("");
  const [submittingApproval, setSubmittingApproval] = useState(false);

  const fetchInspections = async () => {
    setLoading(true);
    try {
      const stageParam = stageFilter === "ALL" ? "ALL" : stageFilter;
      const res = await fetch(`/api/qc/inspections?stage=${stageParam}`);
      if (res.ok) {
        const data = await res.json();
        setInspections(data.inspections || []);
      } else {
        const data = await res.json().catch(() => ({}));
        showToast("error", data.error || "Could not load inspections.");
      }
    } catch {
      showToast("error", "Failed to load inline inspections");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchInspections();
  }, [stageFilter]);

  // Filter pending order items that need First-5 Inline QC
  const pendingOrderLines: { order: OrderItem; item: OrderItem["items"][0] }[] = [];
  orders.forEach((ord) => {
    ord.items.forEach((it) => {
      if (it.status === "pending_inline_qc") {
        pendingOrderLines.push({ order: ord, item: it });
      }
    });
  });

  // Handle open create inspection
  const handleOpenCreate = () => {
    if (pendingOrderLines.length > 0) {
      setSelectedOrderId(pendingOrderLines[0].order.id);
      setSelectedOrderItemId(pendingOrderLines[0].item.id);
    } else if (orders.length > 0 && orders[0].items.length > 0) {
      setSelectedOrderId(orders[0].id);
      setSelectedOrderItemId(orders[0].items[0].id);
    }
    if (floors.length > 0) {
      setSelectedFloorId(floors[0].id);
      if (floors[0].departments && floors[0].departments.length > 0) {
        setSelectedDeptId(floors[0].departments[0].id);
      }
    }
    setShowCreateModal(true);
  };

  const handleStartInlineInspection = (order: OrderItem, item: OrderItem["items"][number]) => {
    setCreateStage("inline");
    setSelectedOrderId(order.id);
    setSelectedOrderItemId(item.id);
    setShowCreateModal(true);
  };

  // Submit create inspection
  const handleCreateInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrderId || !selectedOrderItemId) {
      showToast("error", "Please select an order and product line item");
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/qc/inspections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: createStage,
          orderId: selectedOrderId,
          orderItemId: selectedOrderItemId,
          floorId: selectedFloorId || undefined,
          departmentId: selectedDeptId || undefined,
          notes: createNotes || undefined,
          inspectedQuantity: createStage==="inline"?undefined:Number(sampleQuantity),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast("error", data.error || "Failed to create First-5 inspection");
        return;
      }
      showToast("success", `First-5 Inspection ${data.inspection.inspection_number} initialized.`);
      setShowCreateModal(false);
      setCreateNotes("");
      setSampleQuantity("");
      await fetchInspections();
      await onRefreshOrders();
      // Directly open workspace
      handleOpenWorkspace(data.inspection.id);
    } catch {
      showToast("error", "Network error creating inspection");
    } finally {
      setCreating(false);
    }
  };

  // Open Workspace for an inspection
  const handleOpenWorkspace = async (inspectionId: string) => {
    setLoadingInspection(true);
    try {
      const res = await fetch(`/api/qc/inspections/${inspectionId}`);
      if (!res.ok) {
        showToast("error", "Failed to load inspection details");
        return;
      }
      const data = await res.json();
      const insp: FullInspectionDetail = data.inspection;
      setActiveInspection(insp);
      setLocalItems(insp.items || []);
      setLocalDefects(insp.defects || []);
      setAcceptedQty(insp.accepted_quantity ?? 0);
      setReworkQty(insp.rework_quantity ?? 0);
      setRejectedQty(insp.rejected_quantity ?? 0);
      setActivePiece(1);
      await fetchEvidence(insp.id);
    } catch {
      showToast("error", "Failed to retrieve inspection details");
    } finally {
      setLoadingInspection(false);
    }
  };

  // Checklist Item Result Toggle
  const handleItemResultChange = (itemId: string, newResult: "pass" | "fail" | "na") => {
    setLocalItems((prev) =>
      prev.map((item) => (item.id === itemId ? { ...item, result: newResult, reviewed:true } : item))
    );
  };

  // Measured Value Change with auto pass/fail tolerance evaluation
  const handleMeasuredValueChange = (itemId: string, valStr: string) => {
    const val = valStr === "" ? null : parseFloat(valStr);
    setLocalItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;
        let newResult = item.result;
        if (val !== null && item.nominal_value !== null && item.tolerance_mm !== null) {
          const diff = Math.abs(val - item.nominal_value);
          newResult = diff <= item.tolerance_mm ? "pass" : "fail";
        }
        return {
          ...item,
          measured_value: val,
          result: newResult, reviewed:false,
        };
      })
    );
  };

  // Drop CAD Defect Pin on Blueprint
  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!activeInspection || !["draft", "in_progress"].includes(activeInspection.status)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / rect.width) * 100);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * 100);
    setPinX(x);
    setPinY(y);
    setShowAddDefect(true);
  };

  // Add Defect Pin to piece
  const handleAddDefectPin = () => {
    const newDefect: DefectDetail = {
      piece_number: activePiece,
      defect_code: defectCode,
      defect_category: defectCategory,
      severity: defectSeverity,
      action_recommended: defectAction,
      description: defectDesc,
      cad_x: pinX,
      cad_y: pinY,
    };
    setLocalDefects([...localDefects, newDefect]);
    setShowAddDefect(false);
    showToast("success", `Defect pin (${defectCode}) added to Piece #${activePiece}`);
  };

  // Save Progress or Submit
  const handleSaveProtocol = async (submitForReview: boolean) => {
    if (!activeInspection) return;

    // Quantity invariant check on client
    const sum = acceptedQty + reworkQty + rejectedQty;
    if (submitForReview && sum !== activeInspection.inspected_quantity) {
      showToast(
        "error",
        `Accepted + rework + rejected must equal ${activeInspection.inspected_quantity}; currently ${sum}.`
      );
      return;
    }

    setSavingProtocol(true);
    try {
      const itemsPayload = localItems.map((it) => ({
        id: it.id,
        result: it.result,
        reviewed: it.reviewed ?? !!it.verified_at,
        measuredValue: it.measured_value,
        remarks: it.remarks,
      }));

      const defectsPayload = localDefects.map((df) => ({
        id: df.id,
        pieceNumber: df.piece_number,
        defectCode: df.defect_code,
        defectCategory: df.defect_category,
        severity: df.severity,
        description: df.description,
        actionRecommended: df.action_recommended,
        cadX: df.cad_x,
        cadY: df.cad_y,
      }));

      const res = await fetch(`/api/qc/inspections/${activeInspection.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: itemsPayload,
          defects: defectsPayload,
          acceptedQuantity: acceptedQty,
          reworkQuantity: reworkQty,
          rejectedQuantity: rejectedQty,
          submit: submitForReview,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        showToast("error", data.error || "Failed to save inspection protocol");
        return;
      }

      showToast(
        "success",
        submitForReview
          ? "Inspection submitted to QA Manager for First-5 clearance review!"
          : "Draft inspection protocol saved successfully."
      );

      setActiveInspection(null);
      await fetchInspections();
      await onRefreshOrders();
    } catch {
      showToast("error", "Error saving inspection");
    } finally {
      setSavingProtocol(false);
    }
  };

  // QA Manager Approval Submission
  const handleExecuteApproval = async () => {
    if (!targetInspectionForApproval) return;
    setSubmittingApproval(true);
    try {
      const res = await fetch(`/api/qc/inspections/${targetInspectionForApproval.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: approvalDecision,
          notes: approvalNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast("error", data.error || "Failed to record approval decision");
        return;
      }
      showToast(
        "success",
        approvalDecision === "approved"
          ? "First-5 Clearance Granted! Production order line advanced to 'in_production'."
          : `Inspection marked as ${approvalDecision.replace("_", " ")}.`
      );
      setShowApprovalModal(false);
      setTargetInspectionForApproval(null);
      setApprovalNotes("");
      await fetchInspections();
      await onRefreshOrders();
    } catch {
      showToast("error", "Network error approving inspection");
    } finally {
      setSubmittingApproval(false);
    }
  };

  // Filtering inspections
  const filteredInspections = inspections.filter((insp) => {
    const matchSearch =
      insp.inspection_number.toLowerCase().includes(search.toLowerCase()) ||
      insp.order_number.toLowerCase().includes(search.toLowerCase()) ||
      insp.product_name.toLowerCase().includes(search.toLowerCase()) ||
      insp.sku.toLowerCase().includes(search.toLowerCase());

    const matchStatus = statusFilter === "ALL" || insp.status === statusFilter;
    return matchSearch && matchStatus;
  });

  // Calculate Metrics
  const totalCount = inspections.length;
  const pendingClearanceCount = pendingOrderLines.length;
  const approvedCount = inspections.filter((i) => i.status === "approved").length;
  const reworkCount = inspections.filter((i) => i.status === "rework_required").length;

  return (
    <div className="space-y-5">
      {/* Top Banner & Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm">
        <div>
          <h1 className="text-2xl font-bold text-qa-navy tracking-tight">Inline & Stage Inspections</h1>
          <p className="text-sm text-qa-muted mt-1">
            First-5 sample pieces protocol and manufacturing stage quality control.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={fetchInspections}
            disabled={loading}
            className="p-2 rounded-lg border border-qa-border text-qa-text hover:bg-qa-bg transition"
            title="Refresh Inspections"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin text-qa-accent" : ""}`} />
          </button>
          {(hasPermission(user?.roleId || "", "qc:create") || hasPermission(user?.roleId || "", "qc:create_assigned")) && <button
            onClick={handleOpenCreate}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-qa-navy text-white text-sm font-medium hover:bg-qa-blue shadow-sm transition"
          >
            <Plus className="w-4 h-4 text-qa-accent" />
            <span>New Inspection</span>
          </button>}
        </div>
      </div>

      {/* Pending production order lines are the work queue for first-5 inline QC. */}
      <section className="border border-qa-border bg-white" aria-labelledby="inline-order-queue-title">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-qa-border px-4 py-3">
          <div>
            <h2 id="inline-order-queue-title" className="text-base font-bold text-qa-navy">Orders awaiting inline QC</h2>
            <p className="mt-0.5 text-xs text-qa-muted">New production order lines appear here until inline inspection starts.</p>
          </div>
          <span className="border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-bold text-amber-800">
            {pendingOrderLines.length} pending
          </span>
        </div>
        {pendingOrderLines.length === 0 ? (
          <p className="px-4 py-4 text-sm text-qa-muted">No order lines are waiting for inline QC. Refresh the order list to check for new orders.</p>
        ) : (
          <ul className="divide-y divide-qa-border">
            {pendingOrderLines.map(({ order, item }) => (
              <li key={item.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-semibold text-qa-navy">{order.order_number} <span className="font-normal text-qa-muted">· {item.sku}</span></p>
                  <p className="mt-0.5 text-sm text-qa-text">{item.productName} · {item.orderedQuantity} ordered</p>
                </div>
                {(hasPermission(user?.roleId || "", "qc:create") || hasPermission(user?.roleId || "", "qc:create_assigned")) && (
                  <button type="button" onClick={() => handleStartInlineInspection(order, item)}
                    className="min-h-10 shrink-0 border border-qa-navy bg-qa-navy px-4 py-2 text-sm font-semibold text-white hover:bg-qa-blue">
                    Start inline QC
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* KPI Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-qa-surface border border-qa-border rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-qa-muted uppercase tracking-wider">Total Inspections</span>
            <ClipboardCheck className="w-4 h-4 text-qa-accent" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono text-qa-navy">{totalCount}</span>
          </div>
        </div>

        <div className="bg-qa-surface border border-qa-border rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-qa-muted uppercase tracking-wider">Pending Review</span>
            <AlertTriangle className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono text-amber-600">{pendingClearanceCount}</span>
          </div>
        </div>

        <div className="bg-qa-surface border border-qa-border rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-qa-muted uppercase tracking-wider">Approved</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono text-emerald-600">{approvedCount}</span>
          </div>
        </div>

        <div className="bg-qa-surface border border-qa-border rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-qa-muted uppercase tracking-wider">Sample Balance</span>
            <ShieldCheck className="w-4 h-4 text-qa-accent" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-xs font-bold font-mono text-qa-navy">A + R + X = 5</span>
            <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded font-bold">
              Verified
            </span>
          </div>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-qa-surface border border-qa-border rounded-xl p-3 shadow-sm">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-qa-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search inspection #, order, SKU..."
            className="w-full pl-9 pr-3 py-1.5 bg-qa-bg border border-qa-border rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-qa-accent"
          />
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <Filter className="w-3.5 h-3.5 text-qa-muted" />
          <select
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            className="px-2.5 py-1.5 bg-qa-bg border border-qa-border rounded-lg text-xs font-semibold text-qa-text focus:outline-none"
          >
            <option value="ALL">All Stages</option>
            <option value="inline">Inline QC</option>
            <option value="raw_material">Raw Material QC</option>
            <option value="component">Component QC</option>
            <option value="white_goods">White Goods QC</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-2.5 py-1.5 bg-qa-bg border border-qa-border rounded-lg text-xs font-semibold text-qa-text focus:outline-none"
          >
            <option value="ALL">All Statuses</option>
            <option value="draft">Draft Protocol</option>
            <option value="submitted">Submitted (Under Review)</option>
            <option value="approved">Approved & Cleared</option>
            <option value="rework_required">Rework Required</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>
      </div>

      {/* Inspections Table */}
      <div className="bg-qa-surface border border-qa-border rounded-xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table data-mobile-cards className="w-full text-left text-xs">
            <thead className="bg-qa-bg border-b border-qa-border text-qa-muted font-bold uppercase tracking-wider">
              <tr>
                <th className="py-3 px-4">Inspection #</th>
                <th className="py-3 px-4">Order & Line</th>
                <th className="py-3 px-4">Product & Drawing</th>
                <th className="py-3 px-4">First-5 Protocol</th>
                <th className="py-3 px-4">Disposition (A/R/X)</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Clearance Gate</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-qa-border">
              {filteredInspections.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-qa-muted">
                    <ClipboardCheck className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <span>No Inline QC inspections found matching your filter.</span>
                  </td>
                </tr>
              ) : (
                filteredInspections.map((insp) => (
                  <tr key={insp.id} className="hover:bg-qa-bg/50 transition">
                    <td data-label="Inspection #" className="py-3 px-4 font-mono font-bold text-qa-navy">
                      <div className="flex items-center gap-1.5">
                        <span className="text-qa-accent font-semibold">{insp.inspection_number}</span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span
                          className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded font-bold border ${
                            insp.stage === "raw_material"
                              ? "bg-amber-100 text-amber-800 border-amber-200"
                              : insp.stage === "component"
                              ? "bg-cyan-100 text-cyan-800 border-cyan-200"
                              : insp.stage === "white_goods"
                              ? "bg-indigo-100 text-indigo-800 border-indigo-200"
                              : "bg-emerald-100 text-emerald-800 border-emerald-200"
                          }`}
                        >
                          {insp.stage.replace(/_/g, " ")}
                        </span>
                        <span className="text-[10px] text-qa-muted font-sans">
                          {new Date(insp.created_at).toLocaleDateString()}
                        </span>
                      </div>
                    </td>
                    <td data-label="Order & Line" className="py-3 px-4">
                      <span className="font-bold text-qa-navy font-mono">{insp.order_number}</span>
                      <span className="text-[10px] text-qa-muted block">
                        Batch: {insp.batch_number || "BATCH-1"} • Ordered: {insp.ordered_quantity} pcs
                      </span>
                    </td>
                    <td data-label="Product & Drawing" className="py-3 px-4">
                      <span className="font-bold text-qa-navy">{insp.product_name}</span>
                      <div className="flex items-center gap-1.5 text-[10px] text-qa-muted font-mono mt-0.5">
                        <span className="bg-slate-100 px-1 py-0.2 rounded font-semibold text-slate-700">
                          {insp.sku}
                        </span>
                        {insp.drawing_number && (
                          <span className="text-qa-accent">
                            CAD: {insp.drawing_number} ({insp.drawing_version})
                          </span>
                        )}
                      </div>
                    </td>
                    <td data-label="First-5 Protocol" className="py-3 px-4">
                      <div className="flex items-center gap-1 font-mono">
                        <span className="bg-blue-50 text-blue-700 px-2 py-0.5 rounded font-bold text-[10px] border border-blue-200">
                          {insp.inspected_quantity} sampled
                        </span>
                      </div>
                      <span className="text-[10px] text-qa-muted block mt-0.5">
                        Floor: {insp.floor_code || "Unassigned"}
                      </span>
                    </td>
                    <td data-label="Disposition" className="py-3 px-4 font-mono text-[11px]">
                      <div className="flex items-center gap-1.5">
                        <span className="text-emerald-700 font-bold bg-emerald-50 px-1.5 py-0.2 rounded" title="Accepted">
                          {insp.accepted_quantity} A
                        </span>
                        <span className="text-amber-700 font-bold bg-amber-50 px-1.5 py-0.2 rounded" title="Rework">
                          {insp.rework_quantity} R
                        </span>
                        <span className="text-red-700 font-bold bg-red-50 px-1.5 py-0.2 rounded" title="Rejected">
                          {insp.rejected_quantity} X
                        </span>
                      </div>
                      {insp.defect_count > 0 && (
                        <span className="text-[10px] text-red-600 block font-sans font-semibold mt-0.5">
                          {insp.defect_count} defect(s) pinned
                        </span>
                      )}
                    </td>
                    <td data-label="Status" className="py-3 px-4">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                          insp.status === "approved"
                            ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                            : insp.status === "rework_required"
                            ? "bg-amber-100 text-amber-800 border border-amber-300"
                            : insp.status === "rejected"
                            ? "bg-red-100 text-red-800 border border-red-300"
                            : insp.status === "submitted"
                            ? "bg-blue-100 text-blue-800 border border-blue-300"
                            : "bg-slate-100 text-slate-700 border border-slate-300"
                        }`}
                      >
                        {insp.status.replace("_", " ")}
                      </span>
                    </td>
                    <td data-label="Clearance gate" className="py-3 px-4">
                      {insp.status === "approved" && insp.accepted_quantity === 5 ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded font-mono">
                          <Check className="w-3 h-3 text-emerald-600" />
                          <span>CLEARED (in_production)</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded font-mono">
                          <AlertTriangle className="w-3 h-3 text-amber-600" />
                          <span>HOLD (pending_inline_qc)</span>
                        </span>
                      )}
                    </td>
                    <td data-label="Actions" className="py-3 px-4 text-right space-x-1.5">
                      <a href={`/qc/inspection/${insp.id}`} className="mr-2 inline-block border border-qa-border px-2 py-1 text-[11px]">Details</a>
                      <button
                        onClick={() => handleOpenWorkspace(insp.id)}
                        className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-qa-navy font-semibold text-[11px] transition"
                      >
                        {["draft", "in_progress"].includes(insp.status) && (hasPermission(user?.roleId || "", "qc:update_all") || hasPermission(user?.roleId || "", "qc:update_assigned")) ? "Inspect" : "View"}
                      </button>
                      {(user?.roleId === "QA_MANAGER" || user?.isSuperAdmin) && insp.status === "submitted" && (
                        <button
                          onClick={() => {
                            setTargetInspectionForApproval(insp);
                            setShowApprovalModal(true);
                          }}
                          className="px-2.5 py-1 rounded bg-qa-navy text-white hover:bg-qa-blue font-bold text-[11px] transition shadow-sm"
                        >
                          Review & Clear
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL: CREATE FIRST-5 INSPECTION */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-qa-surface rounded-xl max-w-lg w-full p-6 shadow-2xl border border-qa-border animate-in fade-in">
            <div className="flex items-center justify-between border-b border-qa-border pb-3 mb-4">
              <div>
                <h3 className="text-base font-semibold text-qa-navy">New Stage Inspection</h3>
                <p className="text-xs text-qa-muted mt-0.5">
                  Select a production order line and inspection stage.
                </p>
              </div>
              <button
                onClick={() => setShowCreateModal(false)}
                className="text-qa-muted hover:text-qa-text"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateInspection} className="space-y-4 text-xs">
              <div>
                <label className="font-semibold text-qa-text block mb-1">
                  Manufacturing Inspection Stage
                </label>
                <select
                  value={createStage}
                  onChange={(e) => setCreateStage(e.target.value as any)}
                  className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg font-semibold text-xs"
                >
                  <option value="inline">Inline QC (First-5 Piece Clearance)</option>
                  <option value="raw_material">Raw Material QC (Receiving Verification)</option>
                  <option value="component">Component QC (Sub-Assembly Inspection)</option>
                  <option value="white_goods">White Goods QC (Pre-Inline Stage)</option>
                </select>
              </div>

              <SearchSelect label="Order line" required value={selectedOrderId && selectedOrderItemId ? `${selectedOrderId}|${selectedOrderItemId}` : ""}
                onChange={value=>{const [order,item]=value.split("|");setSelectedOrderId(order||"");setSelectedOrderItemId(item||"");}}
                options={(pendingOrderLines.length ? pendingOrderLines : orders.flatMap(order=>order.items.map(item=>({order,item}))))
                  .map(({order,item})=>({value:order.id+"|"+item.id,label:order.order_number+" · "+item.sku+" · "+item.productName}))}/>

              <div className="grid grid-cols-2 gap-3">
                <SearchSelect label="Factory floor" value={selectedFloorId}
                  onChange={value=>{setSelectedFloorId(value);setSelectedDeptId("");}}
                  options={floors.map(f=>({value:f.id,label:f.name+" ("+f.code+")"}))}/>
                <SearchSelect label="Department" value={selectedDeptId} onChange={setSelectedDeptId}
                  options={(floors.find(f=>f.id===selectedFloorId)?.departments||[]).map(d=>({value:d.id,label:d.name+" ("+d.code+")"}))}/>
              </div>
              {createStage!=="inline"&&<label className="block text-sm font-semibold">Sample quantity
                <input type="number" required min={1} max={10000} value={sampleQuantity} onChange={e=>setSampleQuantity(e.target.value)}
                  className="mt-1 block w-full border bg-white px-3 py-2"/>
              </label>}
              <div>
                <label className="font-semibold text-qa-text block mb-1">Inspector Notes (Optional)</label>
                <textarea
                  value={createNotes}
                  onChange={(e) => setCreateNotes(e.target.value)}
                  placeholder="e.g. Initial setup batch after knife sharpening."
                  rows={2}
                  className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs"
                />
              </div>

              <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-blue-900 text-[11px] leading-relaxed">
                {createStage==="inline" ? "Inline QC creates a First-5 inspection. Record the actual outcomes before submitting." : "Enter the approved sample quantity for this inspection."}
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-3 py-2 rounded-lg text-qa-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 rounded-lg bg-qa-navy text-white font-bold flex items-center gap-1.5 shadow"
                >
                  {creating && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>{creating ? "Creating..." : "Initialize First-5 Inspection"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* FULLSCREEN WORKSPACE MODAL: FIRST-5 PIECES EXECUTION */}
      {activeInspection && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex justify-center items-center p-2 sm:p-4">
          <div className="bg-qa-surface rounded-xl w-full max-w-5xl h-[92vh] flex flex-col shadow-2xl border border-qa-border overflow-hidden">
            {/* Modal Header */}
            <div className="p-4 bg-qa-navy text-white flex items-center justify-between border-b border-slate-700">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded bg-qa-accent flex items-center justify-center font-bold text-white shadow">
                  <ClipboardCheck className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-sm text-qa-accent">
                      {activeInspection.inspection_number}
                    </span>
                    <a href={`/qc/inspection/${activeInspection.id}`} className="rounded bg-blue-600 px-2 py-1 text-xs font-semibold text-white">Open checklist</a>
                    <a href={`/qc/tests?inspectionId=${activeInspection.id}`} className="rounded bg-blue-600 px-2 py-1 text-xs font-semibold text-white">Record tests</a>
                    <span className="text-xs bg-slate-800 text-slate-300 px-2 py-0.5 rounded font-mono">
                      Order: {activeInspection.order_number}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                        activeInspection.status === "approved"
                          ? "bg-emerald-600 text-white"
                          : activeInspection.status === "submitted"
                          ? "bg-blue-600 text-white"
                          : "bg-amber-600 text-white"
                      }`}
                    >
                      {activeInspection.status.replace("_", " ")}
                    </span>
                  </div>
                  <h2 className="text-xs text-slate-200 mt-0.5">
                    {activeInspection.product_name} ({activeInspection.sku}) • Tolerance: ±{Number(activeInspection.tolerance_mm).toFixed(2)} mm
                  </h2>
                </div>
              </div>
              <button
                onClick={() => setActiveInspection(null)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-qa-blue transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* 5-PIECE TABS */}
            <div className="bg-qa-bg px-4 py-2 border-b border-qa-border flex items-center justify-between overflow-x-auto">
              <div className="flex items-center gap-2">
                {activeInspection.inspected_quantity>20&&<label className="text-sm">Piece
                  <input type="number" min={1} max={activeInspection.inspected_quantity} value={activePiece}
                    onChange={e=>{const n=Number(e.target.value);if(Number.isInteger(n)&&n>=1&&n<=activeInspection.inspected_quantity)setActivePiece(n);}}
                    className="ml-2 w-20 border bg-white px-2 py-1"/>
                </label>}
                {(activeInspection.inspected_quantity>20?[activePiece]:Array.from({length:activeInspection.inspected_quantity},(_,i)=>i+1)).map((pNum) => {
                  const pieceItems = localItems.filter((it) => it.piece_number === pNum);
                  const pieceDefects = localDefects.filter((df) => df.piece_number === pNum);
                  const hasFails = pieceItems.some((it) => it.result === "fail") || pieceDefects.length > 0;
                  const allPass = pieceItems.length > 0 && pieceItems.every((it) => (it.reviewed ?? !!it.verified_at) && it.result === "pass") && pieceDefects.length === 0;

                  return (
                    <button
                      key={pNum}
                      onClick={() => setActivePiece(pNum)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition font-mono ${
                        activePiece === pNum
                          ? "bg-qa-navy text-white shadow-sm"
                          : "bg-white text-slate-700 hover:bg-slate-100 border border-qa-border"
                      }`}
                    >
                      <span>Piece #{pNum}</span>
                      {hasFails ? (
                        <span className="w-2 h-2 rounded-full bg-red-500" title="Defects or Out of Tolerance" />
                      ) : allPass ? (
                        <span className="w-2 h-2 rounded-full bg-emerald-500" title="Pass" />
                      ) : (
                        <span className="w-2 h-2 rounded-full bg-slate-300" title="Incomplete" />
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="text-[11px] font-mono text-qa-muted hidden sm:block">
                Inspector: <span className="font-semibold text-qa-navy">{user?.fullName}</span>
              </div>
            </div>

            {/* Content Area: Checklist & CAD Defect Pinning */}
            <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Left Column: Checklist Items for active piece (7 Cols) */}
              <div className="lg:col-span-7 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-qa-navy text-xs uppercase tracking-wider flex items-center gap-1.5">
                    <ClipboardCheck className="w-4 h-4 text-qa-accent" />
                    <span>Inspection Checklist — Piece #{activePiece}</span>
                  </h3>
                  <span className="text-[11px] text-qa-muted font-mono">
                    {localItems.filter((it) => it.piece_number === activePiece).length} checkpoints
                  </span>
                </div>

                <button type="button" className="border px-3 py-2 text-sm" onClick={()=>setLocalItems(items=>items.map(i=>
                  i.piece_number===activePiece && (i.item_type!=="measurement" || i.measured_value!=null) ? {...i,reviewed:true} : i))}>
                  Confirm displayed results for this piece
                </button>
                <p className="text-xs">Reviewed: {localItems.filter(i=>i.piece_number===activePiece&&(i.reviewed ?? !!i.verified_at)).length} / {localItems.filter(i=>i.piece_number===activePiece).length}</p>
                <div className="space-y-3">
                  {localItems
                    .filter((it) => it.piece_number === activePiece)
                    .map((item) => {
                      const isMeasured = item.item_type === "measurement";
                      const diff =
                        item.measured_value !== null && item.nominal_value !== null
                          ? item.measured_value - item.nominal_value
                          : null;
                      const withinTol =
                        diff !== null && item.tolerance_mm !== null
                          ? Math.abs(diff) <= item.tolerance_mm
                          : null;

                      return (
                        <div
                          key={item.id}
                          className="p-3 bg-qa-bg rounded-lg border border-qa-border text-xs space-y-2"
                        >
                          {item.result==="fail"&&<label className="block text-sm">Failure notes
                      <input className="mt-1 w-full border bg-white px-2 py-2" value={item.remarks||""}
                        onChange={e=>setLocalItems(items=>items.map(i=>i.id===item.id?{...i,remarks:e.target.value}:i))}/>
                    </label>}
                    <div className="flex items-start justify-between gap-2">
                            <div>
                              <span className="font-semibold text-qa-navy block">{item.item_name}</span>
                              <span className="text-[10px] text-qa-muted uppercase font-mono">
                                Type: {item.item_type}
                              </span>
                            </div>

                            {/* Pass / Fail / NA buttons */}
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleItemResultChange(item.id, "pass")}
                                className={`px-2 py-1 rounded font-bold text-[10px] transition ${
                                  (item.reviewed ?? !!item.verified_at) && item.result === "pass"
                                    ? "bg-emerald-600 text-white shadow-sm"
                                    : "bg-slate-200 text-slate-700 hover:bg-slate-300"
                                }`}
                              >
                                Pass
                              </button>
                              <button
                                type="button"
                                onClick={() => handleItemResultChange(item.id, "fail")}
                                className={`px-2 py-1 rounded font-bold text-[10px] transition ${
                                  item.result === "fail"
                                    ? "bg-red-600 text-white shadow-sm"
                                    : "bg-slate-200 text-slate-700 hover:bg-slate-300"
                                }`}
                              >
                                Fail
                              </button>
                              <button
                                type="button"
                                onClick={() => handleItemResultChange(item.id, "na")}
                                className={`px-2 py-1 rounded font-semibold text-[10px] transition ${
                                  item.result === "na"
                                    ? "bg-slate-600 text-white shadow-sm"
                                    : "bg-slate-200 text-slate-700 hover:bg-slate-300"
                                }`}
                              >
                                N/A
                              </button>
                            </div>
                          </div>

                          {/* Measurement Input with live tolerance calculation */}
                          {isMeasured && (
                            <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center gap-3">
                              <div className="flex items-center gap-1.5 font-mono">
                                <span className="text-qa-muted text-[11px]">Nominal:</span>
                                <span className="font-bold text-qa-navy">{item.nominal_value} mm</span>
                                <span className="text-qa-accent text-[11px]">
                                  (±{item.tolerance_mm} mm)
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5">
                                <label className="text-qa-muted text-[11px]">Measured:</label>
                                <input
                                  type="number"
                                  step="0.01"
                                  value={item.measured_value ?? ""}
                                  onChange={(e) => handleMeasuredValueChange(item.id, e.target.value)}
                                  placeholder="e.g. 2001.2"
                                  className="w-24 px-2 py-1 bg-white border border-qa-border rounded font-mono text-xs font-bold"
                                />
                                <span className="text-[10px] text-qa-muted">mm</span>
                              </div>

                              {withinTol !== null && (
                                <span
                                  className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                                    withinTol
                                      ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                                      : "bg-red-100 text-red-800 border border-red-300"
                                  }`}
                                >
                                  {withinTol ? "Pass" : "Out of Tolerance"}{" "}
                                  ({diff !== null && diff > 0 ? `+${diff.toFixed(2)}` : diff?.toFixed(2)} mm)
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>

                {/* PHOTOGRAPHIC EVIDENCE (M5 CAMERA ENGINE) */}
                <div className="pt-4 border-t border-qa-border space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Camera className="w-4 h-4 text-qa-accent" />
                      <span className="font-bold text-xs text-qa-navy uppercase tracking-wider">
                        Photographic Evidence — Piece #{activePiece}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCameraPieceNumber(activePiece);
                        setCameraDefectId(null);
                        setCameraDefectCode(null);
                        setShowCameraModal(true);
                      }}
                      className="px-2.5 py-1 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 font-bold text-[11px] flex items-center gap-1.5 transition"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>Take Photo (Live Camera)</span>
                    </button>
                  </div>

                  {evidenceList.filter((ev) => ev.piece_number === activePiece).length === 0 ? (
                    <div className="p-3 bg-qa-bg rounded-lg border border-dashed border-qa-border text-center text-qa-muted text-[11px]">
                      No photographic evidence captured yet for Piece #{activePiece}.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {evidenceList
                        .filter((ev) => ev.piece_number === activePiece)
                        .map((ev) => (
                          <div
                            key={ev.id}
                            onClick={() => setViewingEvidence(ev)}
                            className="group relative bg-slate-900 border border-slate-700 rounded-lg overflow-hidden cursor-pointer shadow hover:border-qa-accent transition"
                          >
                            <img
                              src={`/api/qc/evidence/${ev.id}/view?variant=watermarked`}
                              alt="Evidence thumbnail"
                              className="w-full h-24 object-cover group-hover:scale-105 transition"
                              onContextMenu={(e) => e.preventDefault()}
                            />
                            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent flex flex-col justify-end p-1.5 text-white">
                              <span className="text-[9px] font-mono font-bold text-emerald-400 truncate">
                                SHA: {ev.sha256_original.slice(0, 10)}...
                              </span>
                              <span className="text-[8px] text-slate-300">
                                {new Date(ev.server_received_at).toLocaleTimeString()}
                              </span>
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Right Column: Interactive CAD Defect Pinning (5 Cols) */}
              <div className="lg:col-span-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-qa-navy text-xs uppercase tracking-wider flex items-center gap-1.5">
                    <FileCode className="w-4 h-4 text-qa-accent" />
                    <span>CAD Technical Drawing & Defect Pins</span>
                  </h3>
                  <span className="text-[10px] font-mono text-qa-accent">Click to Pin</span>
                </div>

                {/* Interactive CAD Canvas */}
                <div
                  onClick={handleCanvasClick}
                  className="h-60 bg-slate-950 border border-slate-800 rounded-lg relative cursor-crosshair overflow-hidden shadow-inner flex items-center justify-center select-none"
                  title="Click on the drawing schematic to log a defect at that CAD coordinate"
                >
                  {/* Drawing Blueprint SVG Wireframe */}
                  <div className="absolute inset-0 opacity-40 bg-[linear-gradient(to_right,#1e293b_1px,transparent_1px),linear-gradient(to_bottom,#1e293b_1px,transparent_1px)] bg-[size:1.5rem_1.5rem]" />

                  {/* SVG Drawing Outline */}
                  <svg className="w-48 h-32 text-blue-400 stroke-current fill-none stroke-[1.5]" viewBox="0 0 200 120">
                    <rect x="20" y="20" width="160" height="24" rx="2" />
                    <line x1="30" y1="44" x2="30" y2="105" />
                    <line x1="45" y1="44" x2="45" y2="105" />
                    <line x1="155" y1="44" x2="155" y2="105" />
                    <line x1="170" y1="44" x2="170" y2="105" />
                    <line x1="20" y1="105" x2="180" y2="105" strokeDasharray="3 3" />
                  </svg>

                  {/* Blueprint Metadata Label */}
                  <div className="absolute top-2 left-2 text-[10px] font-mono text-emerald-400">
                    {activeInspection.drawing_number || "CAD-DWG-001"} ({activeInspection.drawing_version || "v1.0"})
                  </div>

                  {/* Pinned Defects on Piece #activePiece */}
                  {localDefects
                    .filter((df) => df.piece_number === activePiece)
                    .map((df, idx) => (
                      <div
                        key={idx}
                        style={{ left: `${df.cad_x ?? 50}%`, top: `${df.cad_y ?? 50}%` }}
                        className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-red-600 text-white font-mono text-[9px] font-bold flex items-center justify-center border-2 border-white shadow-lg animate-pulse"
                        title={`${df.defect_code}: ${df.description}`}
                      >
                        {idx + 1}
                      </div>
                    ))}
                </div>

                {/* Defect List for active piece */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-qa-navy">
                      Logged Defects on Piece #{activePiece}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAddDefect(true)}
                      className="text-xs text-qa-accent font-semibold hover:underline flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Log Defect</span>
                    </button>
                  </div>

                  <div className="max-h-40 overflow-y-auto space-y-1.5">
                    {localDefects.filter((df) => df.piece_number === activePiece).length === 0 ? (
                      <div className="text-[11px] text-qa-muted text-center py-3 bg-qa-bg rounded border border-qa-border">
                        Zero defects recorded on Piece #{activePiece}.
                      </div>
                    ) : (
                      localDefects
                        .filter((df) => df.piece_number === activePiece)
                        .map((df, idx) => (
                          <div
                            key={idx}
                            className="p-2 bg-red-50 border border-red-200 rounded text-xs flex items-center justify-between"
                          >
                            <div>
                              <div className="flex items-center gap-1.5 font-mono">
                                <span className="font-bold text-red-900">[{df.defect_code}]</span>
                                <span className="text-[10px] text-red-700 uppercase font-semibold">
                                  {df.severity} • {df.action_recommended}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-700 mt-0.5">{df.description}</p>
                              <span className="text-[9px] text-qa-muted font-mono">
                                CAD: ({df.cad_x}%, {df.cad_y}%)
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setLocalDefects(localDefects.filter((_, i) => i !== idx));
                              }}
                              className="text-red-500 hover:text-red-800 p-1"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Bar: Quantity Invariant Tracker & Submissions */}
            <div className="p-4 bg-qa-bg border-t border-qa-border flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              {/* Real-time Invariant Validator */}
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-bold text-qa-navy font-mono">Quantities:</span>
                  <div className="flex items-center gap-1">
                    <label className="text-emerald-700 font-semibold font-mono text-[11px]">Acc:</label>
                    <input
                      type="number"
                      min="0"
                      max={activeInspection.inspected_quantity}
                      value={acceptedQty}
                      onChange={(e) => setAcceptedQty(parseInt(e.target.value) || 0)}
                      className="w-12 px-1.5 py-1 bg-white border border-qa-border rounded font-mono font-bold text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    <label className="text-amber-700 font-semibold font-mono text-[11px]">Rework:</label>
                    <input
                      type="number"
                      min="0"
                      max={activeInspection.inspected_quantity}
                      value={reworkQty}
                      onChange={(e) => setReworkQty(parseInt(e.target.value) || 0)}
                      className="w-12 px-1.5 py-1 bg-white border border-qa-border rounded font-mono font-bold text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    <label className="text-red-700 font-semibold font-mono text-[11px]">Rej:</label>
                    <input
                      type="number"
                      min="0"
                      max={activeInspection.inspected_quantity}
                      value={rejectedQty}
                      onChange={(e) => setRejectedQty(parseInt(e.target.value) || 0)}
                      className="w-12 px-1.5 py-1 bg-white border border-qa-border rounded font-mono font-bold text-xs"
                    />
                  </div>
                </div>

                {/* Invariant Status Badge */}
                {acceptedQty + reworkQty + rejectedQty === activeInspection.inspected_quantity ? (
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold font-mono bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1">
                    <Check className="w-3 h-3 text-emerald-600" />
                    <span>Total matches {activeInspection.inspected_quantity}</span>
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold font-mono bg-red-100 text-red-800 border border-red-300 flex items-center gap-1">
                    <AlertOctagon className="w-3 h-3 text-red-600" />
                    <span>Recorded {acceptedQty + reworkQty + rejectedQty} / {activeInspection.inspected_quantity}</span>
                  </span>
                )}
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveInspection(null)}
                  className="px-3 py-1.5 rounded-lg text-qa-muted text-xs hover:bg-slate-200"
                >
                  Close
                </button>
                {["draft", "in_progress"].includes(activeInspection.status) &&
                  (hasPermission(user?.roleId || "", "qc:update_all") || hasPermission(user?.roleId || "", "qc:update_assigned")) && (
                  <>
                    <button
                      type="button"
                      disabled={savingProtocol}
                      onClick={() => handleSaveProtocol(false)}
                      className="px-3 py-1.5 rounded-lg border border-qa-border bg-white text-qa-navy font-semibold text-xs hover:bg-slate-50 transition"
                    >
                      Save Draft
                    </button>
                    <button
                      type="button"
                      disabled={savingProtocol || acceptedQty + reworkQty + rejectedQty !== activeInspection.inspected_quantity ||
                        localItems.some(i=>!(i.reviewed ?? !!i.verified_at) || (i.item_type==="measurement" && i.measured_value==null))}
                      onClick={() => handleSaveProtocol(true)}
                      className={`px-4 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 shadow transition ${
                        acceptedQty + reworkQty + rejectedQty === activeInspection.inspected_quantity
                          ? "bg-qa-navy text-white hover:bg-qa-blue"
                          : "bg-slate-300 text-slate-500 cursor-not-allowed"
                      }`}
                    >
                      {savingProtocol && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                      <span>Submit for QA Review</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUB-MODAL: LOG CAD DEFECT PIN */}
      {showAddDefect && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-qa-surface rounded-xl max-w-sm w-full p-5 shadow-2xl border border-qa-border">
            <div className="flex items-center justify-between border-b border-qa-border pb-2 mb-3">
              <h4 className="font-bold text-qa-navy text-xs">Pin Defect on Piece #{activePiece}</h4>
              <button onClick={() => setShowAddDefect(false)} className="text-qa-muted">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-qa-text block mb-1">Defect Code</label>
                <select
                  value={defectCode}
                  onChange={(e) => {
                    setDefectCode(e.target.value);
                    setDefectCategory(defectTypes.find(d => d.code === e.target.value)?.category || "Surface Finish");
                  }}
                  className="w-full px-2.5 py-1.5 bg-qa-bg border border-qa-border rounded font-mono font-semibold text-xs"
                >
                  <option value="SURF-01">SURF-01: Tear-out / Grain Roughness</option>
                  <option value="DIM-02">DIM-02: Dimension Out-of-Tolerance</option>
                  <option value="JOIN-01">JOIN-01: Tenon Gap / Fit Error</option>
                  <option value="FIN-01">FIN-01: Surface Scratch / Dent</option>
                  <option value="WARP-01">WARP-01: Board Cupping / Planarity</option>
                  <optgroup label="General defect types">{defectTypes.map(d =>
                    <option key={d.code} value={d.code}>{d.label}</option>)}</optgroup>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-semibold text-qa-text block mb-1">Severity</label>
                  <select
                    value={defectSeverity}
                    onChange={(e) => setDefectSeverity(e.target.value as "minor" | "major" | "critical")}
                    className="w-full px-2 py-1.5 bg-qa-bg border border-qa-border rounded font-semibold text-xs"
                  >
                    <option value="minor">Minor</option>
                    <option value="major">Major</option>
                    <option value="critical">Critical</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-qa-text block mb-1">Action</label>
                  <select
                    value={defectAction}
                    onChange={(e) =>
                      setDefectAction(e.target.value as "rework" | "scrap_reject" | "concession")
                    }
                    className="w-full px-2 py-1.5 bg-qa-bg border border-qa-border rounded font-semibold text-xs"
                  >
                    <option value="rework">Rework</option>
                    <option value="scrap_reject">Scrap / Reject</option>
                    <option value="concession">Concession</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-semibold text-qa-text block mb-1">Defect Description</label>
                <textarea
                  value={defectDesc}
                  onChange={(e) => setDefectDesc(e.target.value)}
                  rows={2}
                  className="w-full px-2.5 py-1.5 bg-qa-bg border border-qa-border rounded text-xs"
                />
              </div>

              <div className="p-2 bg-slate-100 rounded text-[10px] font-mono text-slate-700 flex justify-between">
                <span>CAD PIN COORDINATES:</span>
                <span>X: {pinX}% | Y: {pinY}%</span>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddDefect(false)}
                  className="px-3 py-1.5 text-qa-muted"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleAddDefectPin}
                  className="px-4 py-1.5 rounded bg-qa-navy text-white font-bold shadow"
                >
                  Save Pin
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CAMERA EVIDENCE CAPTURE MODAL (M5) */}
      {showCameraModal && activeInspection && (
        <CameraEvidenceModal
          isOpen={showCameraModal}
          onClose={() => setShowCameraModal(false)}
          inspectionId={activeInspection.id}
          stage={activeInspection.stage==="raw_material"||activeInspection.stage==="component"||activeInspection.stage==="white_goods"?activeInspection.stage:"inline"}
          orderNumber={activeInspection.order_number}
          sku={activeInspection.sku}
          productName={activeInspection.product_name}
          companyName={user?.tenantName || "NOBLE ART & CRAFT HOUSE"}
          companyWatermark="CONFIDENTIAL QA"
          inspectionNumber={activeInspection.inspection_number}
          inspectorName={user?.fullName || "Assigned Inspector"}
          pieceNumber={cameraPieceNumber}
          defectId={cameraDefectId}
          defectCode={cameraDefectCode}
          evidenceType={cameraDefectId ? "defect_photo" : "inspection_photo"}
          onEvidenceUploaded={async () => {
            if (activeInspection) {
              await fetchEvidence(activeInspection.id);
            }
          }}
          showToast={showToast}
        />
      )}

      {/* EVIDENCE SECURITY VIEWER MODAL (M5) */}
      {viewingEvidence && (
        <EvidenceViewerModal
          evidence={viewingEvidence}
          onClose={() => setViewingEvidence(null)}
          canViewOriginal={user?.roleId === "QA_MANAGER" || user?.isSuperAdmin}
        />
      )}

      {/* MODAL: QA MANAGER APPROVAL & CLEARANCE GATE */}
      {showApprovalModal && targetInspectionForApproval && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-qa-surface rounded-xl max-w-lg w-full p-6 shadow-2xl border border-qa-border">
            <div className="flex items-center justify-between border-b border-qa-border pb-3 mb-4">
              <div>
                <h3 className="text-base font-semibold text-qa-navy">Inspection Approval</h3>
                <p className="text-xs text-qa-muted mt-0.5">
                  Inspection {targetInspectionForApproval.inspection_number} • {targetInspectionForApproval.product_name}
                </p>
              </div>
              <button
                onClick={() => setShowApprovalModal(false)}
                className="text-qa-muted hover:text-qa-text"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div className="p-3 bg-qa-bg border border-qa-border rounded-lg grid grid-cols-3 gap-2 text-center font-mono">
                <div>
                  <span className="text-qa-muted block text-[10px]">ACCEPTED</span>
                  <span className="text-emerald-700 font-bold text-base">
                    {targetInspectionForApproval.accepted_quantity} / 5
                  </span>
                </div>
                <div>
                  <span className="text-qa-muted block text-[10px]">REWORK</span>
                  <span className="text-amber-700 font-bold text-base">
                    {targetInspectionForApproval.rework_quantity} / 5
                  </span>
                </div>
                <div>
                  <span className="text-qa-muted block text-[10px]">REJECTED</span>
                  <span className="text-red-700 font-bold text-base">
                    {targetInspectionForApproval.rejected_quantity} / 5
                  </span>
                </div>
              </div>

              {/* Segregation of Duties notice */}
              <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-lg text-[11px] text-blue-900 leading-tight">
                <strong>Segregation of Duties Enforced:</strong> QA Inspector (
                {targetInspectionForApproval.inspector_name || "Assigned Inspector"}) conducted the measurement protocol. As QA Manager ({user?.fullName}), your sign-off decides full production line clearance.
              </div>

              <div>
                <label className="font-semibold text-qa-text block mb-1">Clearance Decision</label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setApprovalDecision("approved")}
                    className={`py-2 px-2 rounded-lg font-bold text-xs border text-center transition ${
                      approvalDecision === "approved"
                        ? "bg-emerald-600 text-white border-emerald-700 shadow-sm"
                        : "bg-white text-slate-700 border-qa-border hover:bg-slate-50"
                    }`}
                  >
                    Clear Production
                  </button>
                  <button
                    type="button"
                    onClick={() => setApprovalDecision("rework_required")}
                    className={`py-2 px-2 rounded-lg font-bold text-xs border text-center transition ${
                      approvalDecision === "rework_required"
                        ? "bg-amber-600 text-white border-amber-700 shadow-sm"
                        : "bg-white text-slate-700 border-qa-border hover:bg-slate-50"
                    }`}
                  >
                    Rework Required
                  </button>
                  <button
                    type="button"
                    onClick={() => setApprovalDecision("rejected")}
                    className={`py-2 px-2 rounded-lg font-bold text-xs border text-center transition ${
                      approvalDecision === "rejected"
                        ? "bg-red-600 text-white border-red-700 shadow-sm"
                        : "bg-white text-slate-700 border-qa-border hover:bg-slate-50"
                    }`}
                  >
                    Reject Batch
                  </button>
                </div>
              </div>

              <div>
                <label className="font-semibold text-qa-text block mb-1">Manager Sign-off Notes</label>
                <textarea
                  value={approvalNotes}
                  onChange={(e) => setApprovalNotes(e.target.value)}
                  placeholder="e.g. Dimensions verified against CAD DWG-001 v2.0. Joinery sound, cleared for production run."
                  rows={2}
                  className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg text-xs"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowApprovalModal(false)}
                  className="px-3 py-2 rounded-lg text-qa-muted"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={submittingApproval}
                  onClick={handleExecuteApproval}
                  className="px-4 py-2 rounded-lg bg-qa-navy text-white font-bold flex items-center gap-1.5 shadow"
                >
                  {submittingApproval && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>{submittingApproval ? "Recording..." : "Record Sign-off"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
