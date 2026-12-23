"use client";

import React, { useState, useEffect } from "react";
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
  Tag,
  Settings,
  Sparkles,
  Flame,
  Clock,
  Eye,
  Trash2,
  Lock,
  ListOrdered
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

export interface SamplingRule {
  id: string;
  tenant_id: string;
  stage: string;
  name: string;
  rule_type: "fixed_quantity" | "percentage" | "batch" | "milestone" | "manual";
  fixed_quantity: number | null;
  percentage: number | null;
  batch_sample_size: number | null;
  milestone_percentage: number | null;
  is_default: boolean;
  description: string | null;
  created_at: string;
}

export interface PolishingSequenceStep {
  id: string;
  tenant_id: string;
  product_id: string | null;
  product_name?: string;
  product_sku?: string;
  step_number: number;
  step_name: string;
  process_type: "sanding" | "staining" | "sealing" | "coating" | "polishing" | "buffing";
  grit_or_material: string | null;
  cure_time_hours: number | null;
  inspection_criteria: string;
  is_mandatory: boolean;
  created_at: string;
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
  sampling_rule_type: string | null;
  sampling_reason: string | null;
  production_progress_pct: number | null;
  polishing_sequence_id: string | null;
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

export function MidlineQCModule({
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
  const [subTab, setSubTab] = useState<"inspections" | "rules" | "polishing">("inspections");
  const [inspections, setInspections] = useState<InspectionSummary[]>([]);
  const [samplingRules, setSamplingRules] = useState<SamplingRule[]>([]);
  const [polishingSteps, setPolishingSteps] = useState<PolishingSequenceStep[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");

  // Create Inspection Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState("");
  const [selectedOrderItemId, setSelectedOrderItemId] = useState("");
  const [selectedFloorId, setSelectedFloorId] = useState("");
  const [selectedDeptId, setSelectedDeptId] = useState("");
  const [selectedRuleId, setSelectedRuleId] = useState<string>("custom_percentage");
  const [manualSampleQty, setManualSampleQty] = useState<number>(10);
  const [manualSamplingReason, setManualSamplingReason] = useState<string>("");
  const [calculatedSampleQty, setCalculatedSampleQty] = useState<number>(10);
  const [progressPct, setProgressPct] = useState<number>(50);
  const [createNotes, setCreateNotes] = useState("");
  const [creating, setCreating] = useState(false);

  // Active Inspection Workspace Modal
  const [activeInspection, setActiveInspection] = useState<FullInspectionDetail | null>(null);
  const [loadingInspection, setLoadingInspection] = useState(false);
  const [activePiece, setActivePiece] = useState<number>(1);
  const [localItems, setLocalItems] = useState<InspectionItemDetail[]>([]);
  const [localDefects, setLocalDefects] = useState<DefectDetail[]>([]);
  const [acceptedQty, setAcceptedQty] = useState<number>(0);
  const [reworkQty, setReworkQty] = useState<number>(0);
  const [rejectedQty, setRejectedQty] = useState<number>(0);
  const [savingProtocol, setSavingProtocol] = useState(false);

  // Camera & Evidence State (M5 Integration)
  const [evidenceList, setEvidenceList] = useState<EvidenceItem[]>([]);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [cameraPieceNumber, setCameraPieceNumber] = useState<number>(1);
  const [cameraDefectId, setCameraDefectId] = useState<string | null>(null);
  const [cameraDefectCode, setCameraDefectCode] = useState<string | null>(null);
  const [viewingEvidence, setViewingEvidence] = useState<EvidenceItem | null>(null);

  // New Defect Form state in Workspace
  const [newDefectCode, setNewDefectCode] = useState("FIN-01");
  const [newDefectCat, setNewDefectCat] = useState("Finishing & Polishing");
  const [newDefectSev, setNewDefectSev] = useState<"minor" | "major" | "critical">("minor");
  const [newDefectDesc, setNewDefectDesc] = useState("");
  const [newDefectAction, setNewDefectAction] = useState<"rework" | "scrap_reject" | "concession">("rework");
  const [selectedCadX, setSelectedCadX] = useState<number | null>(null);
  const [selectedCadY, setSelectedCadY] = useState<number | null>(null);

  // Approval Modal State
  const [showApprovalModal, setShowApprovalModal] = useState(false);
  const [approvalDecision, setApprovalDecision] = useState<"approved" | "rework_required" | "rejected">("approved");
  const [approvalNotes, setApprovalNotes] = useState("");
  const [submittingApproval, setSubmittingApproval] = useState(false);

  // Create Sampling Rule State
  const [showAddRuleModal, setShowAddRuleModal] = useState(false);
  const [newRuleName, setNewRuleName] = useState("");
  const [newRuleType, setNewRuleType] = useState<"fixed_quantity" | "percentage" | "batch" | "milestone">("percentage");
  const [newRuleFixed, setNewRuleFixed] = useState(10);
  const [newRulePct, setNewRulePct] = useState(10);
  const [newRuleBatch, setNewRuleBatch] = useState(10);
  const [newRuleMilestone, setNewRuleMilestone] = useState(50);
  const [newRuleIsDefault, setNewRuleIsDefault] = useState(false);
  const [newRuleDesc, setNewRuleDesc] = useState("");
  const [savingRule, setSavingRule] = useState(false);

  // Create Polishing Sequence Step State
  const [showAddStepModal, setShowAddStepModal] = useState(false);
  const [newStepNumber, setNewStepNumber] = useState(1);
  const [newStepName, setNewStepName] = useState("");
  const [newStepProcess, setNewStepProcess] = useState<"sanding" | "staining" | "sealing" | "coating" | "polishing" | "buffing">("sanding");
  const [newStepGrit, setNewStepGrit] = useState("220 Grit");
  const [newStepCure, setNewStepCure] = useState<number | "">(2);
  const [newStepCriteria, setNewStepCriteria] = useState("Surface uniform, free of scratches and grain raising");
  const [newStepMandatory, setNewStepMandatory] = useState(true);
  const [savingStep, setSavingStep] = useState(false);

  const isQAManagerOrAdmin = user?.roleId === "QA_MANAGER" || user?.roleId === "COMPANY_ADMIN" || user?.isSuperAdmin;

  const loadData = async () => {
    try {
      setLoading(true);
      const [inspRes, rulesRes, polishRes] = await Promise.all([
        fetch("/api/qc/inspections?stage=midline"),
        fetch("/api/qc/sampling-rules?stage=midline"),
        fetch("/api/qc/polishing-sequences"),
      ]);

      if (inspRes.ok) {
        const data = await inspRes.json();
        setInspections(data.inspections || []);
      } else {
        const data = await inspRes.json().catch(() => ({}));
        showToast("error", data.error || "Could not load midline inspections.");
      }
      if (rulesRes.ok) {
        const data = await rulesRes.json();
        setSamplingRules(data.rules || []);
      }
      if (polishRes.ok) {
        const data = await polishRes.json();
        setPolishingSteps(data.steps || []);
      }
    } catch {
      showToast("error", "Failed to load Midline QC data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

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

  // Recalculate sample quantity when order item or rule changes
  useEffect(() => {
    if (!selectedOrderItemId) return;

    let orderedQty = 100;
    for (const ord of orders) {
      const item = ord.items.find((i) => i.id === selectedOrderItemId);
      if (item) {
        orderedQty = item.orderedQuantity;
        break;
      }
    }

    if (selectedRuleId === "manual") {
      setCalculatedSampleQty(manualSampleQty || 1);
    } else if (selectedRuleId === "custom_percentage") {
      setCalculatedSampleQty(Math.max(1, Math.ceil((orderedQty * 10) / 100)));
    } else {
      const rule = samplingRules.find((r) => r.id === selectedRuleId);
      if (rule) {
        if (rule.rule_type === "fixed_quantity" && rule.fixed_quantity) {
          setCalculatedSampleQty(rule.fixed_quantity);
        } else if (rule.rule_type === "percentage" && rule.percentage) {
          setCalculatedSampleQty(Math.max(1, Math.ceil((orderedQty * Number(rule.percentage)) / 100)));
        } else if (rule.rule_type === "batch" && rule.batch_sample_size) {
          setCalculatedSampleQty(rule.batch_sample_size);
        } else if (rule.rule_type === "milestone") {
          setCalculatedSampleQty(Math.max(1, Math.ceil((orderedQty * (rule.milestone_percentage || 25)) / 100)));
        } else {
          setCalculatedSampleQty(10);
        }
      } else {
        setCalculatedSampleQty(10);
      }
    }
  }, [selectedOrderItemId, selectedRuleId, manualSampleQty, samplingRules, orders]);

  // Open Inspection Workspace
  const openInspectionWorkspace = async (inspId: string) => {
    setLoadingInspection(true);
    try {
      const res = await fetch(`/api/qc/inspections/${inspId}`);
      if (!res.ok) {
        showToast("error", "Failed to load inspection details");
        return;
      }
      const data = await res.json();
      const insp: FullInspectionDetail = data.inspection;

      setActiveInspection(insp);
      setLocalItems(insp.items || []);
      setLocalDefects(insp.defects || []);
      setAcceptedQty(insp.accepted_quantity || 0);
      setReworkQty(insp.rework_quantity || 0);
      setRejectedQty(insp.rejected_quantity || 0);
      setActivePiece(1);
      setSelectedCadX(null);
      setSelectedCadY(null);

      await fetchEvidence(insp.id);
    } catch {
      showToast("error", "Error loading inspection");
    } finally {
      setLoadingInspection(false);
    }
  };

  // Create Inspection
  const handleCreateInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrderId || !selectedOrderItemId) {
      showToast("error", "Please select an Order and Product Line item.");
      return;
    }

    if (selectedRuleId === "manual") {
      if (!manualSamplingReason || manualSamplingReason.trim().length === 0) {
        showToast("error", "Mandatory requirement: Reason is required when manual sampling quantity is used.");
        return;
      }
      if (!manualSampleQty || manualSampleQty <= 0) {
        showToast("error", "Please provide a valid manual sample size.");
        return;
      }
    }

    setCreating(true);
    try {
      const isManual = selectedRuleId === "manual";
      const isCustomPct = selectedRuleId === "custom_percentage";
      const ruleObj = !isManual && !isCustomPct ? samplingRules.find((r) => r.id === selectedRuleId) : null;

      const payload = {
        stage: "midline",
        orderId: selectedOrderId,
        orderItemId: selectedOrderItemId,
        floorId: selectedFloorId || undefined,
        departmentId: selectedDeptId || undefined,
        samplingRuleType: isManual ? "manual" : ruleObj ? ruleObj.rule_type : "percentage",
        samplingRuleId: ruleObj ? ruleObj.id : undefined,
        samplingReason: isManual ? manualSamplingReason.trim() : undefined,
        inspectedQuantity: calculatedSampleQty,
        productionProgressPct: progressPct,
        notes: createNotes || undefined,
      };

      const res = await fetch("/api/qc/inspections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        showToast("error", data.error || "Failed to initiate Midline QC");
        return;
      }

      showToast("success", `Midline Inspection ${data.inspection.inspection_number} created with sample size ${calculatedSampleQty}.`);
      setShowCreateModal(false);
      setSelectedOrderId("");
      setSelectedOrderItemId("");
      setCreateNotes("");
      setManualSamplingReason("");
      await loadData();
      await openInspectionWorkspace(data.inspection.id);
    } catch {
      showToast("error", "Failed to create midline inspection");
    } finally {
      setCreating(false);
    }
  };

  // Save Checklist Item Change
  const handleItemResultChange = (itemId: string, newResult: "pass" | "fail" | "na") => {
    setLocalItems((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, result: newResult, reviewed:true } : it))
    );
  };

  const handleMeasurementChange = (itemId: string, measuredVal: number | null) => {
    setLocalItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it;
        let autoResult: "pass" | "fail" = "pass";
        if (measuredVal !== null && it.nominal_value !== null && it.tolerance_mm !== null) {
          const diff = Math.abs(measuredVal - it.nominal_value);
          if (diff > it.tolerance_mm) {
            autoResult = "fail";
          }
        }
        return { ...it, measured_value: measuredVal, result: autoResult, reviewed:false };
      })
    );
  };

  // Add Defect
  const handleAddDefect = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDefectDesc.trim()) {
      showToast("error", "Please enter a defect description.");
      return;
    }

    const defect: DefectDetail = {
      piece_number: activePiece,
      defect_code: newDefectCode,
      defect_category: newDefectCat,
      severity: newDefectSev,
      description: newDefectDesc.trim(),
      action_recommended: newDefectAction,
      cad_x: selectedCadX,
      cad_y: selectedCadY,
    };

    setLocalDefects((prev) => [...prev, defect]);
    setNewDefectDesc("");
    setSelectedCadX(null);
    setSelectedCadY(null);

    // Auto-update sample pieces count
    if (newDefectAction === "rework") {
      setReworkQty((r) => r + 1);
      setAcceptedQty((a) => Math.max(0, a - 1));
    } else if (newDefectAction === "scrap_reject") {
      setRejectedQty((rej) => rej + 1);
      setAcceptedQty((a) => Math.max(0, a - 1));
    }

    showToast("success", `Defect logged for Piece #${activePiece} (${defect.defect_code})`);
  };

  // Save Protocol Draft or Submit
  const handleSaveProtocol = async (submit: boolean) => {
    if (!activeInspection) return;

    if (submit) {
      const sampleSize = activeInspection.inspected_quantity;
      const total = Number(acceptedQty) + Number(reworkQty) + Number(rejectedQty);
      if (total !== sampleSize) {
        showToast(
          "error",
          `Quantity Invariant Error: Accepted (${acceptedQty}) + Rework (${reworkQty}) + Rejected (${rejectedQty}) = ${total}, must equal total sample size (${sampleSize}).`
        );
        return;
      }
    }

    setSavingProtocol(true);
    try {
      const res = await fetch(`/api/qc/inspections/${activeInspection.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: localItems.map((it) => ({
            id: it.id,
            result: it.result,
        reviewed: it.reviewed ?? !!it.verified_at,
            measuredValue: it.measured_value,
            remarks: it.remarks,
          })),
          defects: localDefects.map((d) => ({
            id: d.id,
            pieceNumber: d.piece_number,
            defectCode: d.defect_code,
            defectCategory: d.defect_category,
            severity: d.severity,
            description: d.description,
            actionRecommended: d.action_recommended,
            cadX: d.cad_x,
            cadY: d.cad_y,
          })),
          acceptedQuantity: Number(acceptedQty),
          reworkQuantity: Number(reworkQty),
          rejectedQuantity: Number(rejectedQty),
          submit,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        showToast("error", data.error || "Failed to update protocol");
        return;
      }

      showToast("success", submit ? "Midline Inspection protocol submitted for QA Manager Approval." : "Draft protocol saved.");
      await loadData();
      await openInspectionWorkspace(activeInspection.id);
    } catch {
      showToast("error", "Error saving inspection protocol");
    } finally {
      setSavingProtocol(false);
    }
  };

  // Submit Approval Decision (QA Manager Only)
  const handleApproveInspection = async () => {
    if (!activeInspection) return;
    setSubmittingApproval(true);

    try {
      const res = await fetch(`/api/qc/inspections/${activeInspection.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: approvalDecision,
          notes: approvalNotes || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        showToast("error", data.error || "Approval decision failed");
        return;
      }

      showToast("success", `Midline Inspection ${data.inspection.inspection_number} status set to ${data.inspection.status.toUpperCase()}`);
      setShowApprovalModal(false);
      await loadData();
      await openInspectionWorkspace(activeInspection.id);
    } catch {
      showToast("error", "Approval error");
    } finally {
      setSubmittingApproval(false);
    }
  };

  // Create Sampling Rule
  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRuleName.trim()) {
      showToast("error", "Rule name is required.");
      return;
    }

    setSavingRule(true);
    try {
      const res = await fetch("/api/qc/sampling-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: "midline",
          name: newRuleName.trim(),
          ruleType: newRuleType,
          fixedQuantity: newRuleType === "fixed_quantity" ? Number(newRuleFixed) : undefined,
          percentage: newRuleType === "percentage" ? Number(newRulePct) : undefined,
          batchSampleSize: newRuleType === "batch" ? Number(newRuleBatch) : undefined,
          milestonePercentage: newRuleType === "milestone" ? Number(newRuleMilestone) : undefined,
          isDefault: newRuleIsDefault,
          description: newRuleDesc.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        showToast("error", data.error || "Failed to create sampling rule");
        return;
      }

      showToast("success", `Sampling rule "${data.rule.name}" created.`);
      setShowAddRuleModal(false);
      setNewRuleName("");
      setNewRuleDesc("");
      await loadData();
    } catch {
      showToast("error", "Error creating sampling rule");
    } finally {
      setSavingRule(false);
    }
  };

  // Delete Sampling Rule
  const handleDeleteRule = async (id: string, name: string) => {
    if (!confirm(`Are you sure you want to delete sampling rule "${name}"?`)) return;

    try {
      const res = await fetch(`/api/qc/sampling-rules/${id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        showToast("error", data.error || "Failed to delete sampling rule");
        return;
      }
      showToast("success", "Sampling rule removed.");
      await loadData();
    } catch {
      showToast("error", "Error deleting sampling rule");
    }
  };

  // Create Polishing Sequence Step
  const handleCreateStep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStepName.trim()) {
      showToast("error", "Step name is required.");
      return;
    }

    setSavingStep(true);
    try {
      const res = await fetch("/api/qc/polishing-sequences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stepNumber: Number(newStepNumber),
          stepName: newStepName.trim(),
          processType: newStepProcess,
          gritOrMaterial: newStepGrit.trim() || undefined,
          cureTimeHours: newStepCure ? Number(newStepCure) : undefined,
          inspectionCriteria: newStepCriteria.trim(),
          isMandatory: newStepMandatory,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        showToast("error", data.error || "Failed to add polishing step");
        return;
      }

      showToast("success", `Polishing step #${data.sequence.step_number} registered.`);
      setShowAddStepModal(false);
      setNewStepName("");
      setNewStepNumber((n) => n + 1);
      await loadData();
    } catch {
      showToast("error", "Error creating polishing step");
    } finally {
      setSavingStep(false);
    }
  };

  // Delete Polishing Step
  const handleDeleteStep = async (id: string, stepNum: number) => {
    if (!confirm(`Delete Polishing Step #${stepNum}?`)) return;

    try {
      const res = await fetch(`/api/qc/polishing-sequences/${id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        showToast("error", data.error || "Failed to remove step");
        return;
      }
      showToast("success", "Polishing step deleted.");
      await loadData();
    } catch {
      showToast("error", "Error deleting polishing step");
    }
  };

  // Filtered Inspections
  const filteredInspections = inspections.filter((insp) => {
    const matchesSearch =
      insp.inspection_number.toLowerCase().includes(search.toLowerCase()) ||
      insp.order_number.toLowerCase().includes(search.toLowerCase()) ||
      insp.sku.toLowerCase().includes(search.toLowerCase()) ||
      insp.product_name.toLowerCase().includes(search.toLowerCase());

    const matchesStatus = statusFilter === "ALL" || insp.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  // Calculate stats
  const totalMidline = inspections.length;
  const approvedMidline = inspections.filter((i) => i.status === "approved").length;
  const inProgressMidline = inspections.filter((i) => i.status === "in_progress" || i.status === "pending_approval").length;
  const reworkMidline = inspections.filter((i) => i.status === "rework_required").length;

  return (
    <div className="space-y-6">
      {/* Module Header */}
      <div className="bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-qa-navy tracking-tight flex items-center gap-2">
              <ClipboardCheck className="w-6 h-6 text-qa-accent" />
              <span>Midline & Polishing QC</span>
            </h1>
            <p className="text-sm text-qa-muted mt-1 max-w-2xl">
              In-process assembly inspection, sampling rules, and polishing sequences.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            {(user?.roleId === "QA_MANAGER" || user?.roleId === "QA_INSPECTOR") && <button
              onClick={() => {
                // Pre-populate sample calculation
                setCalculatedSampleQty(10);
                setShowCreateModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-qa-navy hover:bg-qa-blue text-white text-sm font-medium shadow-sm transition"
            >
              <Plus className="w-4 h-4" />
              <span>Start Midline QC</span>
            </button>}
            <button
              onClick={loadData}
              className="p-2 rounded-lg border border-qa-border hover:bg-qa-bg text-qa-navy transition"
              title="Refresh"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sub-Tab Navigation Bar */}
        <div className="flex items-center gap-3 border-t border-qa-border mt-5 pt-3">
          <button
            onClick={() => setSubTab("inspections")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
              subTab === "inspections"
                ? "bg-qa-navy text-white shadow-sm"
                : "text-qa-muted hover:text-qa-navy hover:bg-slate-100"
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Inspection Register ({totalMidline})</span>
          </button>
          <button
            onClick={() => setSubTab("rules")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
              subTab === "rules"
                ? "bg-qa-navy text-white shadow-sm"
                : "text-qa-muted hover:text-qa-navy hover:bg-slate-100"
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Sampling Rules ({samplingRules.length})</span>
          </button>
          <button
            onClick={() => setSubTab("polishing")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
              subTab === "polishing"
                ? "bg-qa-navy text-white shadow-sm"
                : "text-qa-muted hover:text-qa-navy hover:bg-slate-100"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            <span>Polishing Sequences ({polishingSteps.length})</span>
          </button>
        </div>
      </div>

      {/* SUBTAB 1: INSPECTIONS REGISTER */}
      {subTab === "inspections" && (
        <div className="space-y-5">
          {/* Stats Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="bg-qa-surface border border-qa-border rounded-xl p-4 shadow-sm">
              <span className="text-[11px] font-bold text-qa-muted uppercase tracking-wider block">Total Midline QC</span>
              <span className="text-2xl font-extrabold text-qa-navy mt-1 block">{totalMidline}</span>
              <span className="text-[10px] text-qa-muted">Executed inspections</span>
            </div>
            <div className="bg-qa-surface border border-qa-border rounded-xl p-4 shadow-sm">
              <span className="text-[11px] font-bold text-emerald-600 uppercase tracking-wider block">Approved / Passed</span>
              <span className="text-2xl font-extrabold text-emerald-700 mt-1 block">{approvedMidline}</span>
              <span className="text-[10px] text-emerald-600">Sample verified</span>
            </div>
            <div className="bg-qa-surface border border-qa-border rounded-xl p-4 shadow-sm">
              <span className="text-[11px] font-bold text-amber-600 uppercase tracking-wider block">In Progress</span>
              <span className="text-2xl font-extrabold text-amber-600 mt-1 block">{inProgressMidline}</span>
              <span className="text-[10px] text-amber-600">Active sample check</span>
            </div>
            <div className="bg-qa-surface border border-qa-border rounded-xl p-4 shadow-sm">
              <span className="text-[11px] font-bold text-orange-600 uppercase tracking-wider block">Rework Required</span>
              <span className="text-2xl font-extrabold text-orange-600 mt-1 block">{reworkMidline}</span>
              <span className="text-[10px] text-orange-600">Routed to M6 Rework</span>
            </div>
          </div>

          {/* Search & Filters */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-qa-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search by Inspection #, Order #, SKU..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full bg-qa-surface text-qa-text text-xs rounded-lg pl-9 pr-3 py-2 border border-qa-border focus:outline-none focus:ring-1 focus:ring-qa-accent"
              />
            </div>
            <div className="flex items-center gap-2">
              <Filter className="w-3.5 h-3.5 text-qa-muted" />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="bg-qa-surface text-qa-text text-xs rounded-lg px-2.5 py-1.5 border border-qa-border focus:outline-none focus:ring-1 focus:ring-qa-accent"
              >
                <option value="ALL">All Statuses</option>
                <option value="in_progress">In Progress</option>
                <option value="pending_approval">Pending Approval</option>
                <option value="approved">Approved</option>
                <option value="rework_required">Rework Required</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
          </div>

          {/* Inspections Table */}
          <div className="bg-qa-surface border border-qa-border rounded-xl shadow-sm overflow-hidden">
            {loading ? (
              <div className="p-8 text-center text-xs text-qa-muted">Loading Midline QC records...</div>
            ) : filteredInspections.length === 0 ? (
              <div className="p-8 text-center text-xs text-qa-muted">
                No Midline QC records found. Start an inspection on orders in production.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table data-mobile-cards className="w-full text-left text-xs text-qa-text">
                  <thead className="bg-qa-bg text-qa-muted font-bold uppercase text-[10px] tracking-wider border-b border-qa-border">
                    <tr>
                      <th className="py-3 px-4">Inspection #</th>
                      <th className="py-3 px-4">Order / SKU</th>
                      <th className="py-3 px-4">Sampling Rule</th>
                      <th className="py-3 px-4 text-center">Sampled Pieces</th>
                      <th className="py-3 px-4 text-center">Status</th>
                      <th className="py-3 px-4">Inspector / Floor</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-qa-border">
                    {filteredInspections.map((insp) => (
                      <tr key={insp.id} className="hover:bg-slate-50 transition">
                        <td data-label="Inspection #" className="py-3 px-4">
                          <span className="font-mono font-bold text-qa-navy block">{insp.inspection_number}</span>
                          <span className="text-[10px] text-qa-muted">
                            {new Date(insp.created_at).toLocaleDateString()}
                          </span>
                        </td>
                        <td data-label="Order / SKU" className="py-3 px-4">
                          <span className="font-semibold text-qa-navy block">{insp.order_number}</span>
                          <span className="text-[11px] text-qa-muted">
                            {insp.sku} — {insp.product_name}
                          </span>
                        </td>
                        <td data-label="Sampling rule" className="py-3 px-4">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-100 text-slate-700">
                            {insp.sampling_rule_type || "Configured"}
                          </span>
                          {insp.sampling_reason && (
                            <span className="text-[10px] text-qa-muted block mt-0.5 truncate max-w-[140px]" title={insp.sampling_reason}>
                              Reason: {insp.sampling_reason}
                            </span>
                          )}
                        </td>
                        <td data-label="Sampled pieces" className="py-3 px-4 text-center font-mono">
                          <span className="font-bold text-qa-navy">{insp.inspected_quantity}</span>
                          <div className="text-[10px] text-qa-muted flex items-center justify-center gap-1.5 mt-0.5">
                            <span className="text-emerald-700 font-bold">{insp.accepted_quantity}P</span>
                            <span className="text-amber-700 font-bold">{insp.rework_quantity}RW</span>
                            <span className="text-red-700 font-bold">{insp.rejected_quantity}RJ</span>
                          </div>
                        </td>
                        <td data-label="Status" className="py-3 px-4 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              insp.status === "approved"
                                ? "bg-emerald-100 text-emerald-800"
                                : insp.status === "rework_required"
                                ? "bg-orange-100 text-orange-800"
                                : insp.status === "rejected"
                                ? "bg-red-100 text-red-800"
                                : insp.status === "pending_approval"
                                ? "bg-blue-100 text-blue-800"
                                : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {insp.status.replace("_", " ")}
                          </span>
                        </td>
                        <td data-label="Inspector / Floor" className="py-3 px-4">
                          <span className="font-semibold text-qa-navy block">{insp.inspector_name || "QA Staff"}</span>
                          <span className="text-[10px] text-qa-muted">{insp.floor_name || "Factory Floor"}</span>
                        </td>
                        <td data-label="Actions" className="py-3 px-4 text-right">
                          <a href={`/qc/inspection/${insp.id}`} className="mr-2 inline-block border border-qa-border px-2 py-1 text-[11px]">Details</a>
                          <button
                            onClick={() => openInspectionWorkspace(insp.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-qa-navy hover:bg-qa-blue text-white text-[11px] font-semibold transition"
                          >
                            <Eye className="w-3 h-3" />
                            <span>Workspace</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 2: CONFIGURABLE SAMPLING RULES */}
      {subTab === "rules" && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-qa-navy tracking-tight">Midline QC Sampling Rules</h2>
              <p className="text-xs text-qa-muted">
                Configured sampling methodologies for in-process inspection.
              </p>
            </div>
            {isQAManagerOrAdmin && (
              <button
                onClick={() => setShowAddRuleModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-qa-navy hover:bg-qa-blue text-white text-xs font-semibold shadow-sm transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Sampling Rule</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {samplingRules.map((rule) => (
              <div key={rule.id} className="bg-qa-surface border border-qa-border rounded-xl p-4 shadow-sm flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-blue-100 text-qa-navy">
                      {rule.rule_type.replace("_", " ")}
                    </span>
                    {rule.is_default && (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-100 text-emerald-800">
                        Default
                      </span>
                    )}
                  </div>
                  <h3 className="text-sm font-bold text-qa-navy">{rule.name}</h3>
                  <p className="text-xs text-qa-muted mt-1">{rule.description || "Configured inspection sampling standard."}</p>

                  <div className="mt-3 p-2.5 bg-qa-bg rounded-lg border border-qa-border text-xs font-mono">
                    {rule.rule_type === "fixed_quantity" && (
                      <div className="text-qa-navy font-bold">Fixed Sample: {rule.fixed_quantity} pieces</div>
                    )}
                    {rule.rule_type === "percentage" && (
                      <div className="text-qa-navy font-bold">Sample: {rule.percentage}% of production batch</div>
                    )}
                    {rule.rule_type === "batch" && (
                      <div className="text-qa-navy font-bold">Batch Size: {rule.batch_sample_size} pcs per lot</div>
                    )}
                    {rule.rule_type === "milestone" && (
                      <div className="text-qa-navy font-bold">Milestone Check: {rule.milestone_percentage}% completion</div>
                    )}
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-qa-border flex items-center justify-between text-xs text-qa-muted">
                  <span>Stage: Midline QC</span>
                  {isQAManagerOrAdmin && (
                    <button
                      onClick={() => handleDeleteRule(rule.id, rule.name)}
                      className="text-red-500 hover:text-red-700 transition"
                      title="Delete Rule"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUBTAB 3: CONFIGURABLE POLISHING SEQUENCES */}
      {subTab === "polishing" && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-qa-navy tracking-tight">Furniture Polishing Sequences</h2>
              <p className="text-xs text-qa-muted">
                Configurable sanding, staining, sealing, buffing, and coating steps automatically populated into Midline QC checklists.
              </p>
            </div>
            {isQAManagerOrAdmin && (
              <button
                onClick={() => setShowAddStepModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-qa-navy hover:bg-qa-blue text-white text-xs font-semibold shadow-sm transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Polishing Step</span>
              </button>
            )}
          </div>

          <div className="bg-qa-surface border border-qa-border rounded-xl shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-qa-text">
                <thead className="bg-qa-bg text-qa-muted font-bold uppercase text-[10px] tracking-wider border-b border-qa-border">
                  <tr>
                    <th className="py-3 px-4">Step #</th>
                    <th className="py-3 px-4">Process & Step Name</th>
                    <th className="py-3 px-4">Grit / Material</th>
                    <th className="py-3 px-4 text-center">Cure Time (Hours)</th>
                    <th className="py-3 px-4">Inspection Verification Criteria</th>
                    <th className="py-3 px-4 text-center">Mandatory</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-qa-border">
                  {polishingSteps.map((step) => (
                    <tr key={step.id} className="hover:bg-slate-50 transition">
                      <td className="py-3 px-4 font-mono font-bold text-qa-navy">
                        #{step.step_number}
                      </td>
                      <td className="py-3 px-4">
                        <span className="font-semibold text-qa-navy block">{step.step_name}</span>
                        <span className="text-[10px] text-qa-muted uppercase font-bold tracking-wide">
                          {step.process_type}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-qa-navy">
                        {step.grit_or_material || "N/A"}
                      </td>
                      <td className="py-3 px-4 text-center font-mono">
                        {step.cure_time_hours ? `${step.cure_time_hours} hrs` : "Instant"}
                      </td>
                      <td className="py-3 px-4 text-xs text-qa-muted max-w-xs">
                        {step.inspection_criteria}
                      </td>
                      <td className="py-3 px-4 text-center">
                        {step.is_mandatory ? (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-red-100 text-red-800">
                            Required
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-100 text-slate-700">
                            Optional
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {isQAManagerOrAdmin && (
                          <button
                            onClick={() => handleDeleteStep(step.id, step.step_number)}
                            className="p-1 text-red-500 hover:text-red-700 transition"
                            title="Delete Step"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: START MIDLINE INSPECTION */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-qa-surface border border-qa-border rounded-xl shadow-xl max-w-xl w-full p-6 text-xs text-qa-text">
            <div className="flex items-center justify-between pb-3 border-b border-qa-border mb-4">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="w-5 h-5 text-qa-accent" />
                <h3 className="text-base font-bold text-qa-navy">Initiate Midline QC Inspection</h3>
              </div>
              <button
                onClick={() => setShowCreateModal(false)}
                className="text-qa-muted hover:text-qa-navy p-1 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateInspection} className="space-y-4">
              <SearchSelect label="Production order" required value={selectedOrderId}
                onChange={value=>{setSelectedOrderId(value);setSelectedOrderItemId(orders.find(o=>o.id===value)?.items[0]?.id||"");}}
                options={orders.map(o=>({value:o.id,label:o.order_number,keywords:o.items.map(i=>i.sku+" "+i.productName).join(" ")}))}/>
              {selectedOrderId && <SearchSelect label="Product line" required value={selectedOrderItemId}
                onChange={setSelectedOrderItemId} options={(orders.find(o=>o.id===selectedOrderId)?.items||[])
                  .map(i=>({value:i.id,label:`${i.sku} · ${i.productName} · ${i.orderedQuantity} units`}))}/>}
              {/* Sampling Rule Selection (PRD 7.3 Configurable Sampling) */}
              <div className="bg-slate-50 border border-qa-border rounded-lg p-3 space-y-2">
                <label className="block text-[11px] font-bold text-qa-navy uppercase tracking-wider">
                  Sampling Rule *
                </label>
                <select
                  value={selectedRuleId}
                  onChange={(e) => setSelectedRuleId(e.target.value)}
                  className="w-full bg-qa-surface text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border focus:ring-1 focus:ring-qa-accent"
                >
                  <option value="custom_percentage">Default Standard: 10% of Production Quantity</option>
                  {samplingRules.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.rule_type.replace("_", " ")})
                    </option>
                  ))}
                  <option value="manual">Manual Quantity by QC Manager (Requires Reason Justification)</option>
                </select>

                {/* If Manual Quantity: Mandatory Reason Field */}
                {selectedRuleId === "manual" && (
                  <div className="space-y-2 pt-2 border-t border-slate-200">
                    <div>
                      <label className="block text-[11px] font-bold text-qa-navy mb-1">
                        Manual Sample Piece Count *
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="1000"
                        value={manualSampleQty}
                        onChange={(e) => setManualSampleQty(Number(e.target.value))}
                        required
                        className="w-full bg-qa-surface text-qa-text text-xs rounded-lg px-3 py-1.5 border border-qa-border"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-qa-navy mb-1 flex items-center justify-between">
                        <span>Mandatory Reason Justification *</span>
                        <span className="text-[10px] text-red-600 font-semibold">Enforced by Trigger</span>
                      </label>
                      <textarea
                        rows={2}
                        value={manualSamplingReason}
                        onChange={(e) => setManualSamplingReason(e.target.value)}
                        placeholder="State reason (e.g. Higher defect rate in cutting, client specified 25-piece sample, etc.)..."
                        required
                        className="w-full bg-qa-surface text-qa-text text-xs rounded-lg px-3 py-1.5 border border-qa-border"
                      />
                    </div>
                  </div>
                )}

                {/* Dynamic Calculated Sample Count Display */}
                <div className="flex items-center justify-between text-xs pt-1">
                  <span className="font-semibold text-qa-muted">Effective Inspection Sample:</span>
                  <span className="font-mono font-bold text-qa-navy text-sm px-2 py-0.5 rounded bg-blue-100">
                    {calculatedSampleQty} Sample Pieces (1 ... {calculatedSampleQty})
                  </span>
                </div>
              </div>

              {/* Progress & Factory Floor */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-qa-navy uppercase tracking-wider mb-1">
                    Production Progress (%)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="99"
                    value={progressPct}
                    onChange={(e) => setProgressPct(Number(e.target.value))}
                    className="w-full bg-qa-bg text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border"
                  />
                </div>
                <SearchSelect label="Factory floor" value={selectedFloorId}
                  onChange={value=>{setSelectedFloorId(value);setSelectedDeptId("");}}
                  options={floors.map(f=>({value:f.id,label:f.name+" ("+f.code+")"}))}/>
                <SearchSelect label="Department" value={selectedDeptId} onChange={setSelectedDeptId}
                  options={(floors.find(f=>f.id===selectedFloorId)?.departments||[]).map(d=>({value:d.id,label:d.name+" ("+d.code+")"}))}/>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-qa-navy uppercase tracking-wider mb-1">
                  Inspection Notes
                </label>
                <textarea
                  rows={2}
                  value={createNotes}
                  onChange={(e) => setCreateNotes(e.target.value)}
                  placeholder="Optional assembly notes, machine settings, or batch details..."
                  className="w-full bg-qa-bg text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border"
                />
              </div>

              <div className="pt-3 border-t border-qa-border flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-3 py-2 rounded-lg border border-qa-border text-qa-muted hover:text-qa-navy text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 rounded-lg bg-qa-navy hover:bg-qa-blue text-white text-xs font-semibold shadow-sm transition disabled:opacity-50"
                >
                  {creating ? "Creating..." : "Generate Inspection Protocol"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ADD SAMPLING RULE */}
      {showAddRuleModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-qa-surface border border-qa-border rounded-xl shadow-xl max-w-md w-full p-6 text-xs text-qa-text">
            <div className="flex items-center justify-between pb-3 border-b border-qa-border mb-4">
              <h3 className="text-base font-bold text-qa-navy">Define Midline Sampling Rule</h3>
              <button onClick={() => setShowAddRuleModal(false)} className="text-qa-muted p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateRule} className="space-y-4">
              <div>
                <label className="block text-[11px] font-bold text-qa-navy mb-1">Rule Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Standard 15% Sampling or High-Risk 20 Pieces"
                  value={newRuleName}
                  onChange={(e) => setNewRuleName(e.target.value)}
                  className="w-full bg-qa-bg text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-qa-navy mb-1">Rule Methodology *</label>
                <select
                  value={newRuleType}
                  onChange={(e) => setNewRuleType(e.target.value as any)}
                  className="w-full bg-qa-bg text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border"
                >
                  <option value="percentage">Percentage of Production Quantity</option>
                  <option value="fixed_quantity">Fixed Quantity per Inspection</option>
                  <option value="batch">Per Batch / Lot Size</option>
                  <option value="milestone">Per Production Milestone</option>
                </select>
              </div>

              {newRuleType === "percentage" && (
                <div>
                  <label className="block text-[11px] font-bold text-qa-navy mb-1">Sample Percentage (%) *</label>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={newRulePct}
                    onChange={(e) => setNewRulePct(Number(e.target.value))}
                    required
                    className="w-full bg-qa-bg text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border"
                  />
                </div>
              )}

              {newRuleType === "fixed_quantity" && (
                <div>
                  <label className="block text-[11px] font-bold text-qa-navy mb-1">Fixed Piece Quantity *</label>
                  <input
                    type="number"
                    min="1"
                    max="1000"
                    value={newRuleFixed}
                    onChange={(e) => setNewRuleFixed(Number(e.target.value))}
                    required
                    className="w-full bg-qa-bg text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border"
                  />
                </div>
              )}

              {newRuleType === "batch" && (
                <div>
                  <label className="block text-[11px] font-bold text-qa-navy mb-1">Batch Sample Size *</label>
                  <input
                    type="number"
                    min="1"
                    max="500"
                    value={newRuleBatch}
                    onChange={(e) => setNewRuleBatch(Number(e.target.value))}
                    required
                    className="w-full bg-qa-bg text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border"
                  />
                </div>
              )}

              {newRuleType === "milestone" && (
                <div>
                  <label className="block text-[11px] font-bold text-qa-navy mb-1">Milestone Percentage (%) *</label>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={newRuleMilestone}
                    onChange={(e) => setNewRuleMilestone(Number(e.target.value))}
                    required
                    className="w-full bg-qa-bg text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border"
                  />
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold text-qa-navy mb-1">Description</label>
                <textarea
                  rows={2}
                  value={newRuleDesc}
                  onChange={(e) => setNewRuleDesc(e.target.value)}
                  placeholder="Operational purpose, applicability..."
                  className="w-full bg-qa-bg text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border"
                />
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="defaultCheck"
                  checked={newRuleIsDefault}
                  onChange={(e) => setNewRuleIsDefault(e.target.checked)}
                  className="rounded border-qa-border text-qa-accent"
                />
                <label htmlFor="defaultCheck" className="text-xs text-qa-navy font-semibold">
                  Set as tenant default for Midline QC
                </label>
              </div>

              <div className="pt-3 border-t border-qa-border flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddRuleModal(false)}
                  className="px-3 py-1.5 rounded-lg border border-qa-border text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRule}
                  className="px-4 py-1.5 rounded-lg bg-qa-navy text-white text-xs font-semibold shadow-sm"
                >
                  {savingRule ? "Saving..." : "Create Rule"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ADD POLISHING SEQUENCE STEP */}
      {showAddStepModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-qa-surface border border-qa-border rounded-xl shadow-xl max-w-md w-full p-6 text-xs text-qa-text">
            <div className="flex items-center justify-between pb-3 border-b border-qa-border mb-4">
              <h3 className="text-base font-bold text-qa-navy">Add Polishing Sequence Step</h3>
              <button onClick={() => setShowAddStepModal(false)} className="text-qa-muted p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateStep} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-qa-navy mb-1">Step Number *</label>
                  <input
                    type="number"
                    min="1"
                    max="20"
                    value={newStepNumber}
                    onChange={(e) => setNewStepNumber(Number(e.target.value))}
                    required
                    className="w-full bg-qa-bg text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-qa-navy mb-1">Process Type *</label>
                  <select
                    value={newStepProcess}
                    onChange={(e) => setNewStepProcess(e.target.value as any)}
                    className="w-full bg-qa-bg text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border"
                  >
                    <option value="sanding">Sanding</option>
                    <option value="staining">Staining</option>
                    <option value="sealing">Sealing</option>
                    <option value="coating">Coating</option>
                    <option value="polishing">Polishing</option>
                    <option value="buffing">Buffing</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-qa-navy mb-1">Step Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Intermediate Surface Sanding"
                  value={newStepName}
                  onChange={(e) => setNewStepName(e.target.value)}
                  className="w-full bg-qa-bg text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-qa-navy mb-1">Grit / Material</label>
                  <input
                    type="text"
                    placeholder="e.g. 220 Grit Silicon Carbide"
                    value={newStepGrit}
                    onChange={(e) => setNewStepGrit(e.target.value)}
                    className="w-full bg-qa-bg text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-qa-navy mb-1">Cure Time (Hours)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    placeholder="e.g. 4"
                    value={newStepCure}
                    onChange={(e) => setNewStepCure(e.target.value === "" ? "" : Number(e.target.value))}
                    className="w-full bg-qa-bg text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-qa-navy mb-1">Inspection Criteria *</label>
                <textarea
                  rows={2}
                  required
                  placeholder="What must the inspector verify at this stage?"
                  value={newStepCriteria}
                  onChange={(e) => setNewStepCriteria(e.target.value)}
                  className="w-full bg-qa-bg text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border"
                />
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="stepMandatoryCheck"
                  checked={newStepMandatory}
                  onChange={(e) => setNewStepMandatory(e.target.checked)}
                  className="rounded border-qa-border text-qa-accent"
                />
                <label htmlFor="stepMandatoryCheck" className="text-xs text-qa-navy font-semibold">
                  Mandatory gate before proceeding to subsequent step
                </label>
              </div>

              <div className="pt-3 border-t border-qa-border flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddStepModal(false)}
                  className="px-3 py-1.5 rounded-lg border border-qa-border text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingStep}
                  className="px-4 py-1.5 rounded-lg bg-qa-navy text-white text-xs font-semibold shadow-sm"
                >
                  {savingStep ? "Saving..." : "Save Step"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* INSPECTION WORKSPACE MODAL (FULL SAMPLE EXECUTION 1 ... N) */}
      {activeInspection && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
          <div className="bg-qa-surface border border-qa-border rounded-xl shadow-2xl max-w-6xl w-full max-h-[92vh] flex flex-col overflow-hidden text-xs text-qa-text">
            {/* Modal Header */}
            <div className="bg-qa-navy text-white px-5 py-3.5 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-qa-accent flex items-center justify-center text-white">
                  <ClipboardCheck className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm tracking-tight">{activeInspection.inspection_number}</span>
                    <a href={`/qc/inspection/${activeInspection.id}`} className="rounded bg-blue-600 px-2 py-1 text-xs font-semibold text-white">Open checklist</a>
                    <a href={`/qc/tests?inspectionId=${activeInspection.id}`} className="rounded bg-blue-600 px-2 py-1 text-xs font-semibold text-white">Record tests</a>
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-800 text-slate-300">
                      Midline QC
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        activeInspection.status === "approved"
                          ? "bg-emerald-500 text-white"
                          : activeInspection.status === "rework_required"
                          ? "bg-orange-500 text-white"
                          : "bg-amber-500 text-slate-900"
                      }`}
                    >
                      {activeInspection.status.replace("_", " ")}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-300 mt-0.5">
                    Order: <span className="font-bold text-white">{activeInspection.order_number}</span> | SKU:{" "}
                    <span className="font-bold text-white">{activeInspection.sku}</span> ({activeInspection.product_name})
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {user?.roleId === "QA_MANAGER" && activeInspection.status === "submitted" && (
                  <button
                    onClick={() => setShowApprovalModal(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs transition shadow-sm"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Manager Approval</span>
                  </button>
                )}
                <button
                  onClick={() => setActiveInspection(null)}
                  className="text-slate-300 hover:text-white p-1 rounded-lg"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* Piece Selector (Piece 1 ... N) */}
              <div className="bg-qa-bg border border-qa-border rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold text-qa-navy uppercase tracking-wider">
                    Sample Pieces ({activeInspection.inspected_quantity} Total):
                  </span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {activeInspection.inspected_quantity > 20 ? (
                    <label className="flex items-center gap-2 text-sm">
                      Piece number
                      <input type="number" min={1} max={activeInspection.inspected_quantity}
                        value={activePiece} className="w-24 border border-qa-border bg-white px-2 py-2"
                        onChange={(event) => {
                          const piece = Number(event.target.value);
                          if (Number.isInteger(piece) && piece >= 1 && piece <= activeInspection.inspected_quantity) setActivePiece(piece);
                        }} />
                    </label>
                  ) : Array.from({ length: activeInspection.inspected_quantity }, (_, i) => i + 1).map((piece) => {
                    const pieceItems = localItems.filter((it) => it.piece_number === piece);
                    const pieceHasFail = pieceItems.some((it) => it.result === "fail");
                    const reviewed = pieceItems.length>0 && pieceItems.every(it=>it.reviewed ?? !!it.verified_at);
                    const pieceDefects = localDefects.filter((d) => d.piece_number === piece);
                    const isSelected = activePiece === piece;

                    return (
                      <button
                        key={piece}
                        onClick={() => setActivePiece(piece)}
                        className={`px-3 py-1.5 rounded-lg font-mono text-xs font-bold transition flex items-center gap-1.5 ${
                          isSelected
                            ? "bg-qa-navy text-white shadow"
                            : pieceHasFail || pieceDefects.length > 0
                            ? "bg-red-100 text-red-800 border border-red-300"
                            : "bg-qa-surface text-qa-text border border-qa-border hover:bg-slate-100"
                        }`}
                      >
                        <span>#{piece}</span>
                        {pieceHasFail || pieceDefects.length > 0 ? (
                          <AlertTriangle className="w-3 h-3 text-red-600" />
                        ) : (
                          <Check className={"w-3 h-3 "+(reviewed?"text-emerald-600":"text-slate-400")} />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Piece Inspection Panel */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                {/* Left 2 Cols: Checklist & Tolerances */}
                <div className="lg:col-span-2 space-y-4">
                  <div className="bg-qa-surface border border-qa-border rounded-xl p-4 shadow-sm">
                    <div className="flex items-center justify-between mb-3 pb-2 border-b border-qa-border">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-full bg-blue-100 text-qa-navy flex items-center justify-center font-bold text-xs">
                          {activePiece}
                        </span>
                        <h4 className="font-bold text-qa-navy text-sm">
                          Piece #{activePiece} Verification Protocol
                        </h4>
                      </div>
                      <button
                        onClick={() => {
                          setCameraPieceNumber(activePiece);
                          setCameraDefectId(null);
                          setShowCameraModal(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-qa-bg hover:bg-slate-200 text-qa-navy text-xs font-semibold border border-qa-border transition"
                      >
                        <Camera className="w-3.5 h-3.5 text-qa-accent" />
                        <span>Add Photo Evidence</span>
                      </button>
                    </div>

                    <button type="button" className="border px-3 py-2 text-sm" onClick={()=>setLocalItems(items=>items.map(i=>
                      i.piece_number===activePiece && (i.item_type!=="measurement" || i.measured_value!=null) ? {...i,reviewed:true} : i))}>
                      Confirm displayed results for this piece
                    </button>
                    <p className="text-xs">Reviewed: {localItems.filter(i=>i.piece_number===activePiece&&(i.reviewed ?? !!i.verified_at)).length} / {localItems.filter(i=>i.piece_number===activePiece).length}</p>
                    {/* Checklist & Measurement Items */}
                    <div className="space-y-3">
                      {localItems
                        .filter((it) => it.piece_number === activePiece)
                        .map((item) => (
                          <div
                            key={item.id}
                            className={`p-3 rounded-lg border transition ${
                              item.result === "fail"
                                ? "bg-red-50 border-red-300"
                                : (item.reviewed ?? !!item.verified_at) && item.result === "pass"
                                ? "bg-slate-50 border-qa-border"
                                : "bg-gray-50 border-gray-200"
                            }`}
                          >
                            {item.result==="fail"&&<label className="block text-sm">Failure notes
                      <input className="mt-1 w-full border bg-white px-2 py-2" value={item.remarks||""}
                        onChange={e=>setLocalItems(items=>items.map(i=>i.id===item.id?{...i,remarks:e.target.value}:i))}/>
                    </label>}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div>
                                <span className="font-bold text-qa-navy block">{item.item_name}</span>
                                {item.item_type === "measurement" && (
                                  <span className="text-[11px] text-qa-muted">
                                    Nominal: {item.nominal_value} {item.unit} | Tolerance: ±{item.tolerance_mm} {item.unit}
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-2">
                                {item.item_type === "measurement" && (
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      step="0.1"
                                      value={item.measured_value ?? ""}
                                      onChange={(e) =>
                                        handleMeasurementChange(
                                          item.id,
                                          e.target.value === "" ? null : Number(e.target.value)
                                        )
                                      }
                                      placeholder="Measured"
                                      className="w-20 px-2 py-1 bg-qa-surface border border-qa-border rounded text-xs font-mono font-bold text-right"
                                    />
                                    <span className="text-[10px] text-qa-muted font-mono">{item.unit}</span>
                                  </div>
                                )}

                                <div className="flex items-center rounded-lg border border-qa-border bg-qa-surface p-0.5">
                                  <button
                                    type="button"
                                    onClick={() => handleItemResultChange(item.id, "pass")}
                                    className={`px-2 py-1 rounded text-[11px] font-bold ${
                                      (item.reviewed ?? !!item.verified_at) && item.result === "pass"
                                        ? "bg-emerald-600 text-white"
                                        : "text-qa-muted hover:text-qa-navy"
                                    }`}
                                  >
                                    Pass
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleItemResultChange(item.id, "fail")}
                                    className={`px-2 py-1 rounded text-[11px] font-bold ${
                                      item.result === "fail"
                                        ? "bg-red-600 text-white"
                                        : "text-qa-muted hover:text-qa-navy"
                                    }`}
                                  >
                                    Fail
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        ))}
                    </div>
                  </div>

                  {/* Evidence Gallery for active inspection */}
                  <div className="bg-qa-surface border border-qa-border rounded-xl p-4 shadow-sm">
                    <div className="flex items-center justify-between mb-3 pb-2 border-b border-qa-border">
                      <span className="font-bold text-qa-navy text-xs uppercase tracking-wider flex items-center gap-1.5">
                        <Camera className="w-3.5 h-3.5 text-qa-accent" />
                        <span>Photographic Evidence (Watermarked)</span>
                      </span>
                      <span className="text-[10px] text-qa-muted">{evidenceList.length} Photos Captured</span>
                    </div>

                    {evidenceList.length === 0 ? (
                      <div className="text-center py-4 text-xs text-qa-muted">
                        No photographic evidence captured yet for this midline inspection.
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {evidenceList.map((ev) => (
                          <div
                            key={ev.id}
                            onClick={() => setViewingEvidence(ev)}
                            className="group relative cursor-pointer border border-qa-border rounded-lg overflow-hidden bg-black/5 aspect-video"
                          >
                            <img
                              src={`/api/qc/evidence/${ev.id}/view?variant=watermarked`}
                              alt="Inspection Evidence"
                              className="w-full h-full object-cover group-hover:scale-105 transition"
                            />
                            <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center text-white text-[10px] font-bold">
                              Piece #{ev.piece_number}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Right Col: Defect Logger & Quantity Invariant */}
                <div className="space-y-4">
                  {/* Defect Logger */}
                  <div className="bg-qa-surface border border-qa-border rounded-xl p-4 shadow-sm space-y-3">
                    <div className="flex items-center justify-between pb-2 border-b border-qa-border">
                      <h4 className="font-bold text-qa-navy text-xs uppercase tracking-wider flex items-center gap-1.5">
                        <AlertOctagon className="w-4 h-4 text-red-500" />
                        <span>Log Defect for Piece #{activePiece}</span>
                      </h4>
                    </div>

                    <form onSubmit={handleAddDefect} className="space-y-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-bold text-qa-muted uppercase">Defect Code</label>
                          <select
                            value={newDefectCode}
                            onChange={(e) => {
                              setNewDefectCode(e.target.value);
                              setNewDefectCat(defectTypes.find(d => d.code === e.target.value)?.category || "Finishing & Polishing");
                            }}
                            className="w-full bg-qa-bg text-qa-text text-xs rounded px-2 py-1.5 border border-qa-border"
                          >
                            <option value="FIN-01">FIN-01 (Orange Peel / Uneven Polishing)</option>
                            <option value="FIN-02">FIN-02 (Surface Scratches / Swirl Marks)</option>
                            <option value="FIN-03">FIN-03 (Blistering / Coat Peeling)</option>
                            <option value="FIN-04">FIN-04 (Stain Color Variance)</option>
                            <option value="FIN-05">FIN-05 (Inadequate Cure / Tackiness)</option>
                            <option value="ASM-01">ASM-01 (Joint Gap &gt; Tolerance)</option>
                            <option value="DIM-01">DIM-01 (Dimensional Deviation)</option>
                            <optgroup label="General defect types">{defectTypes.map(d =>
                              <option key={d.code} value={d.code}>{d.label}</option>)}</optgroup>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-qa-muted uppercase">Severity</label>
                          <select
                            value={newDefectSev}
                            onChange={(e) => setNewDefectSev(e.target.value as any)}
                            className="w-full bg-qa-bg text-qa-text text-xs rounded px-2 py-1.5 border border-qa-border"
                          >
                            <option value="minor">Minor</option>
                            <option value="major">Major</option>
                            <option value="critical">Critical</option>
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold text-qa-muted uppercase">Action</label>
                        <select
                          value={newDefectAction}
                          onChange={(e) => setNewDefectAction(e.target.value as any)}
                          className="w-full bg-qa-bg text-qa-text text-xs rounded px-2 py-1.5 border border-qa-border"
                        >
                          <option value="rework">Rework Required (Route to M6 Rework)</option>
                          <option value="scrap_reject">Scrap / Reject (Route to M6 Register)</option>
                          <option value="concession">Concession (Acceptable with Deviations)</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold text-qa-muted uppercase">Defect Description</label>
                        <textarea
                          rows={2}
                          required
                          value={newDefectDesc}
                          onChange={(e) => setNewDefectDesc(e.target.value)}
                          placeholder="Specific defect observations..."
                          className="w-full bg-qa-bg text-qa-text text-xs rounded px-2 py-1.5 border border-qa-border"
                        />
                      </div>

                      <button
                        type="submit"
                        className="w-full py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold text-xs shadow-sm transition"
                      >
                        Register Defect
                      </button>
                    </form>
                  </div>

                  {/* Registered Defects List */}
                  <div className="bg-qa-surface border border-qa-border rounded-xl p-4 shadow-sm">
                    <span className="font-bold text-qa-navy text-xs uppercase tracking-wider block mb-2">
                      Defects Logged ({localDefects.length})
                    </span>
                    {localDefects.length === 0 ? (
                      <div className="text-center py-2 text-xs text-qa-muted">No defects logged yet.</div>
                    ) : (
                      <div className="space-y-2 max-h-48 overflow-y-auto">
                        {localDefects.map((def, idx) => (
                          <div key={idx} className="p-2 rounded bg-slate-50 border border-qa-border text-[11px]">
                            <div className="flex items-center justify-between font-bold text-qa-navy">
                              <span>
                                Piece #{def.piece_number}: {def.defect_code}
                              </span>
                              <span className="text-[10px] uppercase px-1.5 py-0.2 rounded bg-red-100 text-red-800">
                                {def.action_recommended}
                              </span>
                            </div>
                            <p className="text-qa-muted mt-0.5">{def.description}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Quantity Invariant Panel */}
                  <div className="bg-slate-50 border border-qa-border rounded-xl p-4 shadow-sm space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                      <span className="font-bold text-qa-navy text-xs uppercase tracking-wider">Quantity Reconciliation</span>
                      <span className="text-[10px] font-mono text-qa-muted">
                        Total Sample: {activeInspection.inspected_quantity}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-emerald-800 uppercase">Accepted</label>
                        <input
                          type="number"
                          min="0"
                          max={activeInspection.inspected_quantity}
                          value={acceptedQty}
                          onChange={(e) => setAcceptedQty(Number(e.target.value))}
                          className="w-full bg-qa-surface text-xs font-mono font-bold text-center border border-qa-border rounded py-1"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-amber-800 uppercase">Rework</label>
                        <input
                          type="number"
                          min="0"
                          max={activeInspection.inspected_quantity}
                          value={reworkQty}
                          onChange={(e) => setReworkQty(Number(e.target.value))}
                          className="w-full bg-qa-surface text-xs font-mono font-bold text-center border border-qa-border rounded py-1"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-red-800 uppercase">Rejected</label>
                        <input
                          type="number"
                          min="0"
                          max={activeInspection.inspected_quantity}
                          value={rejectedQty}
                          onChange={(e) => setRejectedQty(Number(e.target.value))}
                          className="w-full bg-qa-surface text-xs font-mono font-bold text-center border border-qa-border rounded py-1"
                        />
                      </div>
                    </div>

                    {Number(acceptedQty) + Number(reworkQty) + Number(rejectedQty) !== activeInspection.inspected_quantity && (
                      <div className="p-2 rounded bg-amber-50 border border-amber-300 text-[11px] text-amber-800 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          Sum ({Number(acceptedQty) + Number(reworkQty) + Number(rejectedQty)}) must equal Sample Size ({activeInspection.inspected_quantity}).
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="bg-qa-bg border-t border-qa-border px-5 py-3 flex items-center justify-between shrink-0">
              <span className="text-xs text-qa-muted">
                Midline Quality Inspection
              </span>

              {(user?.roleId === "QA_MANAGER" || user?.roleId === "QA_INSPECTOR") &&
                ["draft", "in_progress"].includes(activeInspection.status) && <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleSaveProtocol(false)}
                  disabled={savingProtocol}
                  className="px-3.5 py-1.5 rounded-lg border border-qa-border bg-qa-surface text-qa-navy font-semibold text-xs hover:bg-slate-100 transition"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveProtocol(true)}
                  disabled={savingProtocol||localItems.some(i=>!(i.reviewed ?? !!i.verified_at) ||
                    (i.item_type==="measurement" && i.measured_value==null))}
                  className="px-4 py-1.5 rounded-lg bg-qa-navy hover:bg-qa-blue text-white font-semibold text-xs shadow-sm transition"
                >
                  {savingProtocol ? "Submitting..." : "Submit to QA Manager"}
                </button>
              </div>}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: QA MANAGER APPROVAL */}
      {showApprovalModal && activeInspection && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-qa-surface border border-qa-border rounded-xl shadow-xl max-w-md w-full p-6 text-xs text-qa-text">
            <div className="flex items-center justify-between pb-3 border-b border-qa-border mb-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                <h3 className="text-base font-bold text-qa-navy">Manager Quality Clearance</h3>
              </div>
              <button onClick={() => setShowApprovalModal(false)} className="text-qa-muted p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="p-3 bg-slate-50 border border-qa-border rounded-lg text-xs space-y-1">
                <div>Inspection: <span className="font-bold text-qa-navy">{activeInspection.inspection_number}</span></div>
                <div>Sample Size: <span className="font-bold text-qa-navy">{activeInspection.inspected_quantity} pieces</span></div>
                <div className="flex gap-3 pt-1 font-mono">
                  <span className="text-emerald-700 font-bold">{acceptedQty} Accepted</span>
                  <span className="text-amber-700 font-bold">{reworkQty} Rework</span>
                  <span className="text-red-700 font-bold">{rejectedQty} Rejected</span>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-qa-navy mb-1">Clearance Decision *</label>
                <select
                  value={approvalDecision}
                  onChange={(e) => setApprovalDecision(e.target.value as any)}
                  className="w-full bg-qa-bg text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border"
                >
                  <option value="approved">Approved (Sample verified acceptable, production cleared)</option>
                  <option value="rework_required">Rework Required (Auto-create M6 Rework Orders)</option>
                  <option value="rejected">Rejected (Auto-route to M6 Scrap Rejection Register)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-qa-navy mb-1">Approval Notes</label>
                <textarea
                  rows={3}
                  value={approvalNotes}
                  onChange={(e) => setApprovalNotes(e.target.value)}
                  placeholder="Manager observations, root cause instructions, corrective actions..."
                  className="w-full bg-qa-bg text-qa-text text-xs rounded-lg px-3 py-2 border border-qa-border"
                />
              </div>

              <div className="pt-3 border-t border-qa-border flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowApprovalModal(false)}
                  className="px-3 py-1.5 rounded-lg border border-qa-border text-xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleApproveInspection}
                  disabled={submittingApproval}
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs shadow-sm transition"
                >
                  {submittingApproval ? "Recording..." : "Record Clearance Decision"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CAMERA EVIDENCE CAPTURE MODAL (M5 Integration) */}
      {showCameraModal && activeInspection && (
        <CameraEvidenceModal
          isOpen={showCameraModal}
          onClose={() => setShowCameraModal(false)}
          inspectionId={activeInspection.id}
          stage="midline"
          orderNumber={activeInspection.order_number}
          sku={activeInspection.sku}
          productName={activeInspection.product_name}
          companyName={user?.tenantName || "Quality Assurance"}
          companyWatermark="CONFIDENTIAL MIDLINE QC"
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

      {/* EVIDENCE VIEWER MODAL */}
      {viewingEvidence && (
        <EvidenceViewerModal
          evidence={viewingEvidence}
          onClose={() => setViewingEvidence(null)}
        />
      )}
    </div>
  );
}
