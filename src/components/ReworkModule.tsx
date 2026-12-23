"use client";

import React, { useState, useEffect } from "react";
import {
  Wrench,
  AlertTriangle,
  CheckCircle,
  Clock,
  ArrowRight,
  Camera,
  Shield,
  FileText,
  User,
  Building,
  RotateCcw,
  Trash2,
  X,
  ChevronRight,
  Eye,
  Filter,
  Check,
  Calendar,
  AlertCircle
} from "lucide-react";
import { CameraEvidenceModal } from "./CameraEvidenceModal";
import { EvidenceViewerModal, type EvidenceItem as ViewerEvidenceItem } from "./EvidenceViewerModal";
import { SearchSelect } from "./SearchSelect";

interface ReworkOrder {
  id: string;
  rework_number: string;
  original_inspection_id: string;
  defect_id: string | null;
  order_id: string;
  order_item_id: string;
  product_id: string;
  piece_number: number | null;
  defect_category: string;
  defect_description: string;
  defect_location: string | null;
  affected_quantity: number;
  severity: "minor" | "major" | "critical";
  department_id: string | null;
  department_name?: string;
  assigned_to_user_id: string | null;
  assigned_to_name?: string;
  assigned_date: string | null;
  target_completion_date: string | null;
  rework_status: string;
  rework_notes: string | null;
  reinspection_id: string | null;
  reinspection_number?: string;
  reinspection_status?: string;
  order_number: string;
  product_name: string;
  product_sku: string;
  original_inspection_number: string;
  completed_at: string | null;
  completed_by_name?: string;
  created_at: string;
}

interface RejectionRecord {
  id: string;
  rejection_number: string;
  inspection_id: string;
  order_number: string;
  product_name: string;
  product_sku: string;
  quantity: number;
  reason: string;
  severity: string;
  disposition_status: string;
  disposition_notes: string | null;
  dispositioned_by_name?: string;
  dispositioned_at: string | null;
  created_at: string;
}

interface ReworkEvent {
  id: string;
  from_status: string | null;
  to_status: string;
  actor_name?: string;
  action: string;
  notes: string | null;
  created_at: string;
}

interface EvidenceItem {
  id: string;
  evidence_type: string;
  file_name: string;
  sha256_watermarked: string;
  server_received_at: string;
  watermark_text_burned: string;
  captured_by_name?: string;
}

interface ReworkModuleProps {
  userRole?: string;
  companyName?: string;
}

export default function ReworkModule({ userRole = "QA_MANAGER", companyName = "Manufacturing Corp" }: ReworkModuleProps) {
  const [assignees,setAssignees]=useState<{id:string;full_name:string}[]>([]);
  const [assignee,setAssignee]=useState("");
  const [assigneeError,setAssigneeError]=useState("");
  const [activeTab, setActiveTab] = useState<string>("all");
  const [reworkOrders, setReworkOrders] = useState<ReworkOrder[]>([]);
  const [rejections, setRejections] = useState<RejectionRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [selectedRework, setSelectedRework] = useState<ReworkOrder | null>(null);
  const [reworkEvents, setReworkEvents] = useState<ReworkEvent[]>([]);
  const [beforeEvidence, setBeforeEvidence] = useState<EvidenceItem[]>([]);
  const [afterEvidence, setAfterEvidence] = useState<EvidenceItem[]>([]);
  const [isDetailLoading, setIsDetailLoading] = useState<boolean>(false);

  // Modals
  const [isCameraOpen, setIsCameraOpen] = useState<boolean>(false);
  const [selectedViewerEvidence, setSelectedViewerEvidence] = useState<ViewerEvidenceItem | null>(null);
  const [isDispositionModalOpen, setIsDispositionModalOpen] = useState<boolean>(false);
  const [selectedRejection, setSelectedRejection] = useState<RejectionRecord | null>(null);
  const [dispositionStatus, setDispositionStatus] = useState<string>("scrap");
  const [dispositionNotes, setDispositionNotes] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [actionNotes, setActionNotes] = useState<string>("");
  const canManage=userRole==="QA_MANAGER"||userRole==="COMPANY_ADMIN";
  useEffect(()=>{
    if(!selectedRework?.id||!canManage)return;
    const controller=new AbortController();
    fetch("/api/qc/rework/assignees",{signal:controller.signal}).then(async r=>{
      const data=await r.json();if(!r.ok)throw new Error(data.error||"Could not load owners.");
      setAssignees(data.people||[]);setAssigneeError("");
    }).catch(e=>{if(!controller.signal.aborted)setAssigneeError(String(e));});
    return()=>controller.abort();
  },[selectedRework?.id,canManage]);

  useEffect(() => {
    fetchReworkOrders();
    fetchRejections();
  }, [activeTab]);

  const fetchReworkOrders = async () => {
    try {
      setIsLoading(true);
      const url = activeTab === "all" || activeTab === "rejections"
        ? "/api/qc/rework"
        : `/api/qc/rework?status=${activeTab}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        setReworkOrders(data.reworkOrders || []);
      }
    } catch (err) {
      console.error("Failed to load rework orders:", err);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchRejections = async () => {
    try {
      const res = await fetch("/api/qc/rejections");
      if (res.ok) {
        const data = await res.json();
        setRejections(data.rejections || []);
      }
    } catch (err) {
      console.error("Failed to load rejections:", err);
    }
  };

  const openReworkDetail = async (order: ReworkOrder) => {
    setSelectedRework(order);
    setIsDetailLoading(true);
    setActionNotes("");
    try {
      const res = await fetch(`/api/qc/rework/${order.id}`);
      if (res.ok) {
        const data = await res.json();
        setSelectedRework(data.reworkOrder);
        setReworkEvents(data.events || []);
        setBeforeEvidence(data.evidence?.before || []);
        setAfterEvidence(data.evidence?.after || []);
      }
    } catch (err) {
      console.error("Failed to fetch rework details:", err);
    } finally {
      setIsDetailLoading(false);
    }
  };

  useEffect(()=>{
    const id=new URLSearchParams(window.location.search).get("reworkId");
    if(!id||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(id))return;
    const controller=new AbortController();
    fetch("/api/qc/rework/"+id,{signal:controller.signal}).then(async r=>{
      if(!r.ok)return;const data=await r.json();
      if(!controller.signal.aborted){setSelectedRework(data.reworkOrder);setReworkEvents(data.events||[]);
        setBeforeEvidence(data.evidence?.before||[]);setAfterEvidence(data.evidence?.after||[]);}
    }).catch(()=>{});
    return ()=>controller.abort();
  },[]);
  const handleStatusTransition = async (targetStatus: string) => {
    if (!selectedRework) return;
    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/qc/rework/${selectedRework.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: targetStatus,
          assignedToUserId: targetStatus==="assigned"?assignee:undefined,
          actionNotes: actionNotes || `Status updated to ${targetStatus}`,
        }),
      });

      if (res.ok) {
        await openReworkDetail(selectedRework);
        await fetchReworkOrders();
      } else {
        const err = await res.json();
        alert(err.error || "Failed to update status");
      }
    } catch (err: any) {
      alert(err.message || "Network error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleInitiateReinspection = async () => {
    if (!selectedRework) return;
    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/qc/rework/${selectedRework.id}/reinspect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          notes: actionNotes || `Reinspection initiated for ${selectedRework.rework_number}`,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        alert(`Linked Reinspection #${data.reinspection.inspection_number} successfully launched!`);
        await openReworkDetail(selectedRework);
        await fetchReworkOrders();
      } else {
        const err = await res.json();
        alert(err.error || "Failed to initiate reinspection");
      }
    } catch (err: any) {
      alert(err.message || "Network error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAuthorizeDisposition = async () => {
    if (!selectedRejection) return;
    if (!dispositionNotes.trim()) {
      alert("Please provide justification notes for this disposition.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/qc/rejections/${selectedRejection.id}/disposition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dispositionStatus,
          dispositionNotes,
        }),
      });

      if (res.ok) {
        setIsDispositionModalOpen(false);
        setSelectedRejection(null);
        setDispositionNotes("");
        await fetchRejections();
      } else {
        const err = await res.json();
        alert(err.error || "Failed to authorize disposition");
      }
    } catch (err: any) {
      alert(err.message || "Network error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "open":
        return <span className="px-2 py-0.5 text-xs font-semibold rounded bg-amber-100 text-amber-800">Open</span>;
      case "assigned":
        return <span className="px-2 py-0.5 text-xs font-semibold rounded bg-blue-100 text-blue-800">Assigned</span>;
      case "in_progress":
        return <span className="px-2 py-0.5 text-xs font-semibold rounded bg-indigo-100 text-indigo-800">In Progress</span>;
      case "completed":
        return <span className="px-2 py-0.5 text-xs font-semibold rounded bg-teal-100 text-teal-800">Completed</span>;
      case "awaiting_reinspection":
        return <span className="px-2 py-0.5 text-xs font-semibold rounded bg-purple-100 text-purple-800">Awaiting Reinspection</span>;
      case "reinspection_passed":
        return <span className="px-2 py-0.5 text-xs font-semibold rounded bg-emerald-100 text-emerald-800">Reinspection Passed</span>;
      case "reinspection_failed":
        return <span className="px-2 py-0.5 text-xs font-semibold rounded bg-rose-100 text-rose-800">Reinspection Failed</span>;
      case "rejected":
        return <span className="px-2 py-0.5 text-xs font-semibold rounded bg-rose-200 text-rose-900">Rejected</span>;
      case "closed":
        return <span className="px-2 py-0.5 text-xs font-semibold rounded bg-gray-100 text-gray-700">Closed</span>;
      default:
        return <span className="px-2 py-0.5 text-xs font-semibold rounded bg-gray-100 text-gray-600">{status}</span>;
    }
  };

  const getSeverityBadge = (severity: string) => {
    switch (severity) {
      case "critical":
        return <span className="px-2 py-0.5 text-xs font-semibold rounded bg-red-100 text-red-800">Critical</span>;
      case "major":
        return <span className="px-2 py-0.5 text-xs font-semibold rounded bg-orange-100 text-orange-800">Major</span>;
      case "minor":
        return <span className="px-2 py-0.5 text-xs font-semibold rounded bg-yellow-100 text-yellow-800">Minor</span>;
      default:
        return <span className="px-2 py-0.5 text-xs font-semibold rounded bg-gray-100 text-gray-600">{severity}</span>;
    }
  };

  return (
    <div className="space-y-6">
      {/* Module Title & Stats */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200 pb-5">
        <div>
          <div className="flex items-center gap-3">
            <div className="p-2 bg-indigo-100 text-indigo-700 rounded-lg">
              <Wrench className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-gray-900 tracking-tight">Rework & Rejection Management</h1>
              <p className="text-sm text-gray-500">
                Non-conformance lifecycle, repair actions, and scrap disposition.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="bg-white border border-gray-200 rounded-lg px-3 py-1.5 text-xs font-medium text-gray-600 shadow-sm flex items-center gap-2">
            <Shield className="w-4 h-4 text-emerald-600" />
            <span>Role: <strong className="text-gray-900">{userRole}</strong></span>
          </div>
        </div>
      </div>

      {/* Metrics Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
          <span className="text-xs font-medium text-gray-500 uppercase tracking-wider">Total Reworks</span>
          <div className="text-2xl font-bold text-gray-900 mt-1">{reworkOrders.length}</div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
          <span className="text-xs font-medium text-amber-600 uppercase tracking-wider">In Progress</span>
          <div className="text-2xl font-bold text-amber-700 mt-1">
            {reworkOrders.filter(r => r.rework_status === "in_progress" || r.rework_status === "assigned").length}
          </div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
          <span className="text-xs font-medium text-purple-600 uppercase tracking-wider">Awaiting Reinspect</span>
          <div className="text-2xl font-bold text-purple-700 mt-1">
            {reworkOrders.filter(r => r.rework_status === "awaiting_reinspection" || r.rework_status === "completed").length}
          </div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
          <span className="text-xs font-medium text-emerald-600 uppercase tracking-wider">Reinspected Passed</span>
          <div className="text-2xl font-bold text-emerald-700 mt-1">
            {reworkOrders.filter(r => r.rework_status === "reinspection_passed" || r.rework_status === "closed").length}
          </div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
          <span className="text-xs font-medium text-rose-600 uppercase tracking-wider">Total Rejections</span>
          <div className="text-2xl font-bold text-rose-700 mt-1">{rejections.length}</div>
        </div>
      </div>

      {/* Tab Bar */}
      <div className="border-b border-gray-200">
        <nav className="flex space-x-4 overflow-x-auto pb-1">
          {[
            { id: "all", label: "All Active Reworks" },
            { id: "assigned", label: "Assigned" },
            { id: "in_progress", label: "In Progress" },
            { id: "completed", label: "Completed" },
            { id: "awaiting_reinspection", label: "Awaiting Reinspection" },
            { id: "reinspection_passed", label: "Passed Reinspection" },
            { id: "rejections", label: `Rejections (${rejections.length})` },
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`py-2 px-3 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                activeTab === tab.id
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-gray-600 hover:text-gray-900 hover:bg-gray-100"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </div>

      {/* Main Content Area */}
      {activeTab === "rejections" ? (
        /* Rejections Table */
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-gray-200 flex justify-between items-center bg-gray-50/50">
            <div>
              <h2 className="text-base font-semibold text-gray-900">Scrap & Rejection Register</h2>
              <p className="text-xs text-gray-500">Materials permanently blocked from production clearance</p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200 text-sm">
              <thead className="bg-gray-50 text-gray-600 font-medium">
                <tr>
                  <th className="py-3 px-4 text-left">Rejection #</th>
                  <th className="py-3 px-4 text-left">Order & Product</th>
                  <th className="py-3 px-4 text-left">Quantity</th>
                  <th className="py-3 px-4 text-left">Severity</th>
                  <th className="py-3 px-4 text-left">Reason</th>
                  <th className="py-3 px-4 text-left">Disposition Status</th>
                  <th className="py-3 px-4 text-left">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rejections.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-gray-400">
                      No rejection records logged.
                    </td>
                  </tr>
                ) : (
                  rejections.map(rej => (
                    <tr key={rej.id} className="hover:bg-gray-50/80 transition-colors">
                      <td className="py-3 px-4 font-mono font-medium text-gray-900">{rej.rejection_number}</td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-gray-900">{rej.order_number}</div>
                        <div className="text-xs text-gray-500">{rej.product_sku} — {rej.product_name}</div>
                      </td>
                      <td className="py-3 px-4 font-semibold text-rose-700">{rej.quantity} pc</td>
                      <td className="py-3 px-4">{getSeverityBadge(rej.severity)}</td>
                      <td className="py-3 px-4 text-gray-700 max-w-xs truncate">{rej.reason}</td>
                      <td className="py-3 px-4">
                        {rej.disposition_status === "pending_disposition" ? (
                          <span className="px-2 py-0.5 text-xs font-semibold rounded bg-amber-100 text-amber-800">
                            Pending Disposition
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 text-xs font-semibold rounded bg-gray-100 text-gray-800 capitalize">
                            {rej.disposition_status.replace(/_/g, " ")}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {rej.disposition_status === "pending_disposition" && (userRole === "QA_MANAGER" || userRole === "COMPANY_ADMIN") && (
                          <button
                            onClick={() => {
                              setSelectedRejection(rej);
                              setIsDispositionModalOpen(true);
                            }}
                            className="px-2.5 py-1 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-md transition-colors"
                          >
                            Authorize Disposition
                          </button>
                        )}
                        {rej.disposition_status !== "pending_disposition" && (
                          <span className="text-xs text-gray-400">
                            By {rej.dispositioned_by_name || "Manager"}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Rework Orders Table */
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200 text-sm">
              <thead className="bg-gray-50 text-gray-600 font-medium">
                <tr>
                  <th className="py-3 px-4 text-left">Rework #</th>
                  <th className="py-3 px-4 text-left">Order & Product</th>
                  <th className="py-3 px-4 text-left">Defect Category</th>
                  <th className="py-3 px-4 text-left">Affected Qty</th>
                  <th className="py-3 px-4 text-left">Severity</th>
                  <th className="py-3 px-4 text-left">Department / Assignee</th>
                  <th className="py-3 px-4 text-left">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {isLoading ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-gray-400">
                      Loading rework orders...
                    </td>
                  </tr>
                ) : reworkOrders.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-gray-400">
                      No rework orders matching this status filter.
                    </td>
                  </tr>
                ) : (
                  reworkOrders.map(order => (
                    <tr key={order.id} className="hover:bg-gray-50/80 transition-colors">
                      <td className="py-3 px-4 font-mono font-semibold text-indigo-700">{order.rework_number}</td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-gray-900">{order.order_number}</div>
                        <div className="text-xs text-gray-500">{order.product_sku} — {order.product_name}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-gray-900">{order.defect_category}</div>
                        <div className="text-xs text-gray-500 truncate max-w-xs">{order.defect_description}</div>
                      </td>
                      <td className="py-3 px-4 font-semibold text-gray-800">{order.affected_quantity} pc</td>
                      <td className="py-3 px-4">{getSeverityBadge(order.severity)}</td>
                      <td className="py-3 px-4">
                        <div className="text-gray-900 font-medium">{order.department_name || "Unassigned Floor"}</div>
                        <div className="text-xs text-gray-500 flex items-center gap-1">
                          <User className="w-3 h-3" />
                          {order.assigned_to_name || "Not assigned"}
                        </div>
                      </td>
                      <td className="py-3 px-4">{getStatusBadge(order.rework_status)}</td>
                      <td className="py-3 px-4 text-right">
                        <button
                          onClick={() => openReworkDetail(order)}
                          className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-800 transition-colors inline-flex items-center gap-1"
                        >
                          Manage <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Rework Order Detail Drawer / Modal */}
      {selectedRework && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 backdrop-blur-sm flex justify-end">
          <div className="bg-white w-full max-w-3xl min-h-screen shadow-2xl p-6 overflow-y-auto flex flex-col justify-between">
            <div className="space-y-6">
              {/* Drawer Header */}
              <div className="flex justify-between items-start border-b border-gray-200 pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xl font-bold text-indigo-700">{selectedRework.rework_number}</span>
                    {getStatusBadge(selectedRework.rework_status)}
                    {getSeverityBadge(selectedRework.severity)}
                  </div>
                  <p className="text-sm text-gray-500 mt-1">
                    Linked to Original Inspection #{selectedRework.original_inspection_number} & Order #{selectedRework.order_number}
                  </p>
                </div>
                <button
                  onClick={() => setSelectedRework(null)}
                  className="p-1 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100"
                >
                  <X className="w-6 h-6" />
                </button>
              </div>

              {/* Product & Defect Summary Card */}
              <div className="bg-gray-50 p-4 rounded-xl border border-gray-200 grid grid-cols-2 gap-4 text-sm">
                <div>
                  <span className="text-xs text-gray-500 uppercase font-semibold">Product SKU</span>
                  <div className="font-semibold text-gray-900">{selectedRework.product_sku}</div>
                  <div className="text-xs text-gray-600">{selectedRework.product_name}</div>
                </div>
                <div>
                  <span className="text-xs text-gray-500 uppercase font-semibold">Defect Category</span>
                  <div className="font-semibold text-rose-700">{selectedRework.defect_category}</div>
                  <div className="text-xs text-gray-600">{selectedRework.defect_description}</div>
                </div>
                <div>
                  <span className="text-xs text-gray-500 uppercase font-semibold">Responsible Department</span>
                  <div className="text-gray-800 font-medium">{selectedRework.department_name || "Factory Floor"}</div>
                </div>
                <div>
                  <span className="text-xs text-gray-500 uppercase font-semibold">Assigned Craftsman</span>
                  <div className="text-gray-800 font-medium">{selectedRework.assigned_to_name || "Unassigned"}</div>
                </div>
              </div>

              {/* BEFORE & AFTER PHOTOGRAPHIC EVIDENCE (PRD 10.3 Mandate) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider flex items-center gap-2">
                    <Camera className="w-4 h-4 text-indigo-600" />
                    Photographic Evidence (Before & After Rework)
                  </h3>

                  {(userRole === "QA_INSPECTOR" || userRole === "QA_MANAGER" || userRole === "PRODUCTION_SUPERVISOR") && (
                    <button
                      onClick={() => setIsCameraOpen(true)}
                      className="px-2.5 py-1 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg shadow-sm flex items-center gap-1.5 transition-colors"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      Capture After-Rework Photo
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Before Rework (Original Inspection Defect Photo) */}
                  <div className="bg-amber-50/50 rounded-xl border border-amber-200 p-3 space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold text-amber-900">
                      <span>BEFORE REWORK (Original Defect)</span>
                      <span className="bg-amber-200/80 px-1.5 py-0.5 rounded text-[10px]">Immutable</span>
                    </div>

                    {beforeEvidence.length === 0 ? (
                      <div className="h-32 flex flex-col items-center justify-center border-2 border-dashed border-amber-200 rounded-lg text-gray-400 text-xs">
                        <FileText className="w-6 h-6 mb-1 text-amber-300" />
                        No initial photo linked to defect
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {beforeEvidence.map(ev => (
                          <div
                            key={ev.id}
                            onClick={() => setSelectedViewerEvidence(ev as any)}
                            className="bg-white rounded-lg border border-amber-200 p-2 cursor-pointer hover:shadow-md transition-shadow flex items-center justify-between"
                          >
                            <div className="text-xs truncate max-w-[200px]">
                              <div className="font-semibold text-gray-800">{ev.file_name}</div>
                              <div className="text-[10px] text-gray-500 font-mono">
                                SHA: {ev.sha256_watermarked.substring(0, 12)}...
                              </div>
                            </div>
                            <Eye className="w-4 h-4 text-amber-700" />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* After Rework (Post-Correction Photo) */}
                  <div className="bg-emerald-50/50 rounded-xl border border-emerald-200 p-3 space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold text-emerald-900">
                      <span>AFTER REWORK (Verified Fix)</span>
                      <span className="bg-emerald-200/80 px-1.5 py-0.5 rounded text-[10px]">M5 Watermarked</span>
                    </div>

                    {afterEvidence.length === 0 ? (
                      <div className="h-32 flex flex-col items-center justify-center border-2 border-dashed border-emerald-200 rounded-lg text-gray-400 text-xs">
                        <RotateCcw className="w-6 h-6 mb-1 text-emerald-300" />
                        Awaiting post-rework camera capture
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {afterEvidence.map(ev => (
                          <div
                            key={ev.id}
                            onClick={() => setSelectedViewerEvidence(ev as any)}
                            className="bg-white rounded-lg border border-emerald-200 p-2 cursor-pointer hover:shadow-md transition-shadow flex items-center justify-between"
                          >
                            <div className="text-xs truncate max-w-[200px]">
                              <div className="font-semibold text-gray-800">{ev.file_name}</div>
                              <div className="text-[10px] text-emerald-700 font-mono">
                                SHA: {ev.sha256_watermarked.substring(0, 12)}...
                              </div>
                            </div>
                            <Eye className="w-4 h-4 text-emerald-700" />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Status Action Controls */}
              <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
                <h4 className="text-xs font-bold text-gray-500 uppercase">Workflow Actions & Transitions</h4>

                <div className="flex flex-wrap gap-2">
                  {/* Supervisor/Assigned User transitions */}
                  {selectedRework.rework_status === "open" && canManage && (
                    <div className="w-full space-y-2">
                    <SearchSelect label="Rework owner" value={assignee} onChange={setAssignee}
                      options={assignees.map(p=>({value:p.id,label:p.full_name}))}/>
                    {assigneeError&&<p role="alert" className="text-red-700">{assigneeError}</p>}
                    <button
                      disabled={isSubmitting||!assignee}
                      onClick={() => handleStatusTransition("assigned")}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
                    >
                      Assign Craftsman
                    </button>
                    </div>
                  )}

                  {(selectedRework.rework_status === "open" || selectedRework.rework_status === "assigned") && (
                    <button
                      disabled={isSubmitting}
                      onClick={() => handleStatusTransition("in_progress")}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white"
                    >
                      Start Rework (In Progress)
                    </button>
                  )}

                  {selectedRework.rework_status === "in_progress" && (
                    <button
                      disabled={isSubmitting}
                      onClick={() => handleStatusTransition("completed")}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-teal-600 hover:bg-teal-700 text-white"
                    >
                      Mark Rework Completed
                    </button>
                  )}
                  {selectedRework.rework_status === "reinspection_failed" && <button disabled={isSubmitting}
                    onClick={()=>handleStatusTransition("in_progress")} className="border bg-white px-3 py-2">
                    Resume rework
                  </button>}

                  {selectedRework.rework_status === "completed" && (
                    <button
                      disabled={isSubmitting}
                      onClick={() => handleStatusTransition("awaiting_reinspection")}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-purple-600 hover:bg-purple-700 text-white"
                    >
                      Request Reinspection
                    </button>
                  )}

                  {/* QC Inspector / Manager Reinspection Launch */}
                  {(selectedRework.rework_status === "awaiting_reinspection" || selectedRework.rework_status === "completed") && (
                    <button
                      disabled={isSubmitting}
                      onClick={handleInitiateReinspection}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1 shadow-sm"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Initiate QC Reinspection Protocol
                    </button>
                  )}

                  {/* Close button once reinspection passed */}
                  {selectedRework.rework_status === "reinspection_passed" && (userRole === "QA_MANAGER" || userRole === "COMPANY_ADMIN") && (
                    <button
                      disabled={isSubmitting}
                      onClick={() => handleStatusTransition("closed")}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-gray-900 hover:bg-black text-white"
                    >
                      Close Rework Order
                    </button>
                  )}
                </div>

                <div className="mt-2">
                  <label className="text-xs text-gray-500 font-medium">Action Notes / Completion Remarks</label>
                  <input
                    type="text"
                    value={actionNotes}
                    onChange={(e) => setActionNotes(e.target.value)}
                    placeholder="Provide details for this state transition..."
                    className="mt-1 w-full text-xs px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                  />
                </div>
              </div>

              {/* Immutable Event Timeline (Section 10 PRD) */}
              <div className="space-y-3">
                <h4 className="text-xs font-bold text-gray-500 uppercase flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5 text-gray-400" />
                  Append-Only Event History (Non-Repudiation)
                </h4>

                <div className="bg-gray-50 rounded-xl border border-gray-200 p-4 space-y-3 max-h-48 overflow-y-auto">
                  {reworkEvents.length === 0 ? (
                    <div className="text-xs text-gray-400">No events logged yet.</div>
                  ) : (
                    reworkEvents.map(evt => (
                      <div key={evt.id} className="flex items-start gap-3 text-xs">
                        <div className="w-2 h-2 rounded-full bg-indigo-600 mt-1.5 flex-shrink-0" />
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-gray-800 capitalize">{evt.action.replace(/_/g, " ")}</span>
                            <span className="text-[10px] text-gray-400">
                              {new Date(evt.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </div>
                          <div className="text-gray-600 mt-0.5">{evt.notes}</div>
                          <div className="text-[10px] text-gray-400">Actor: {evt.actor_name || "System"}</div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Close Button */}
            <div className="pt-4 border-t border-gray-200 flex justify-end">
              <button
                onClick={() => setSelectedRework(null)}
                className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg"
              >
                Close Drawer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Camera Capture Modal for After-Rework Photo */}
      {isCameraOpen && selectedRework && (
        <CameraEvidenceModal
          isOpen={isCameraOpen}
          onClose={() => setIsCameraOpen(false)}
          inspectionId={selectedRework.original_inspection_id}
          orderNumber={selectedRework.order_number}
          sku={selectedRework.product_sku}
          productName={selectedRework.product_name}
          companyName={companyName}
          companyWatermark="CONFIDENTIAL QA"
          inspectionNumber={selectedRework.original_inspection_number}
          inspectorName={userRole}
          defectId={selectedRework.defect_id}
          defectCode={selectedRework.defect_category}
          reworkOrderId={selectedRework.id}
          evidenceType="rework_after"
          onEvidenceUploaded={async () => {
            setIsCameraOpen(false);
            if (selectedRework) {
              await openReworkDetail(selectedRework);
            }
          }}
          showToast={(_type, text) => {
            alert(text);
          }}
        />
      )}

      {/* Secure Evidence Viewer Modal */}
      {selectedViewerEvidence && (
        <EvidenceViewerModal
          evidence={selectedViewerEvidence}
          canViewOriginal={userRole === "QA_MANAGER" || userRole === "AUDITOR" || userRole === "COMPANY_ADMIN"}
          onClose={() => setSelectedViewerEvidence(null)}
        />
      )}

      {/* Disposition Modal for Rejections */}
      {isDispositionModalOpen && selectedRejection && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex justify-between items-center border-b border-gray-200 pb-3">
              <div className="flex items-center gap-2">
                <Trash2 className="w-5 h-5 text-rose-600" />
                <h3 className="font-bold text-gray-900">Authorize Scrap / Disposition</h3>
              </div>
              <button
                onClick={() => setIsDispositionModalOpen(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="text-sm text-gray-600 space-y-1">
              <div><strong>Rejection #:</strong> {selectedRejection.rejection_number}</div>
              <div><strong>Order / SKU:</strong> {selectedRejection.order_number} ({selectedRejection.product_sku})</div>
              <div><strong>Blocked Quantity:</strong> {selectedRejection.quantity} pc</div>
              <div><strong>Reason:</strong> {selectedRejection.reason}</div>
            </div>

            <div className="space-y-3 pt-2">
              <div>
                <label className="text-xs font-semibold text-gray-700">Disposition Decision</label>
                <select
                  value={dispositionStatus}
                  onChange={(e) => setDispositionStatus(e.target.value)}
                  className="mt-1 w-full text-xs px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="scrap">Scrap / Destruction</option>
                  <option value="return_to_vendor">Return to Vendor (RTV)</option>
                  <option value="downgrade">Downgrade / Factory Second</option>
                  <option value="authorized_disposition">Authorized Concession Release</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-gray-700">Justification & Disposal Notes *</label>
                <textarea
                  value={dispositionNotes}
                  onChange={(e) => setDispositionNotes(e.target.value)}
                  rows={3}
                  placeholder="Mandatory justification for scrap or concession disposition..."
                  className="mt-1 w-full text-xs px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-gray-200">
              <button
                onClick={() => setIsDispositionModalOpen(false)}
                className="px-4 py-2 text-xs font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg"
              >
                Cancel
              </button>
              <button
                disabled={isSubmitting}
                onClick={handleAuthorizeDisposition}
                className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg shadow-sm"
              >
                {isSubmitting ? "Authorizing..." : "Confirm Disposition"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
