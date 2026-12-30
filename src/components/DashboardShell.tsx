"use client";
import { ExcelImport } from "@/components/ExcelImport";
import { ProductImportDialog } from "@/components/ProductImportDialog";
import { SetupGuide } from "@/components/SetupGuide";
import { TaskHome } from "@/components/TaskHome";
import { homeTasks, type AssignedWork } from "@/lib/operations/home-tasks";
import { ProductDrawings } from "./ProductDrawings";
import { OrderEditor } from "@/components/OrderEditor";
import { RecordForm, sendJson } from "@/components/RecordForm";
import { ProductEditor } from "@/components/ProductEditor";
import { orderLabel } from "@/lib/orders/status-labels";
import { ResetLinkButton } from "@/components/ResetLinkButton";
import { InspectorPicker } from "@/components/InspectorPicker";
import { AlertSettings } from "@/components/AlertSettings";
import { CompanyLogoPanel } from "@/components/CompanyLogo";
import { ProductPhoto } from "./ProductPhoto";
import { openRecord, useOpenNew } from "@/lib/use-open-new";

import React, { useCallback, useEffect, useRef, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { WorkspaceFrame } from "./WorkspaceFrame";
import { RoutingFields, emptyRouting, type RoutingFieldsValue } from "./RoutingFields";
import { stageTaskRoles } from "@/lib/manufacturing";
const needsPolishing=(routing:RoutingFieldsValue)=>routing.sourcing==="in_house"||
  (routing.sourcing==="outsource"&&routing.finishInHouse);
import { canOpenWorkspace } from "@/lib/auth/workspace-access";
import { hasPermission } from "@/lib/auth/roles";
import { SearchSelect } from "./SearchSelect";
import { findLines, findProducts, lineLabel } from "@/lib/pickers";
import { LOTS_FROM, SUGGESTED_LOT } from "@/lib/orders/lots";
import { FloorManager } from "./FloorManager";
import Link from "next/link";
import { LineQC } from "./LineQC";
import ReworkModule from "./ReworkModule";
import { FinalQCModule } from "./FinalQCModule";
import { ReportingModule } from "./ReportingModule";
import { LaunchCenterModule } from "./LaunchCenterModule";
import { StageBarChart, StatusDonutChart, TrendAreaChart, type StageMetricItem } from "./QualityCharts";
import { BarChart3 } from "lucide-react";
import { Rocket } from "lucide-react";
import { Truck } from "lucide-react";
import {
  ShieldCheck,
  Building2,
  Layers,
  ClipboardCheck,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Wrench,
  FileSpreadsheet,
  Users,
  LogOut,
  Plus,
  RefreshCw,
  Menu,
  X,
  Lock,
  ChevronDown,
  Mail,
  Phone,
  MapPin,
  HardDrive,
  Edit2,
  UserPlus,
  ShieldAlert,
  Search,
  Filter,
  Check,
  Trash2,
  Settings,
  FileText,
  FileCode,
  Package,
  Calendar,
  Clock,
  Download,
  UploadCloud,
  Eye,
  Sliders,
  ExternalLink,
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

interface TenantItem {
  tenant_id: string;
  tenant_name: string;
  tenant_code: string;
  role_id: string;
  logo_url?: string | null;
}

interface FloorItem {
  id: string;
  name: string;
  code: string;
  description: string | null;
  status: string;
  department_count?: number;
  assigned_user_count?: number;
  departments?: { id: string; name: string; code: string }[];
  created_at: string;
}

interface CompanyDetails {
  id: string;
  code: string;
  name: string;
  domain: string | null;
  logo_url: string | null;
  watermark_text: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  storage_allocation_mb: number;
  storage_used_bytes?: number;
  member_count: number;
  floor_count: number;
  department_count: number;
}

interface UserMember {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  user_status: string;
  mfa_enabled: boolean;
  role_id: string;
  role_name: string;
  role_description?: string;
  membership_status: string;
  joined_at: string;
  assigned_floors: { id: string; name: string; code: string }[];
}

interface RoleDefinitionItem {
  id: string;
  name: string;
  description: string;
  isAssignable: boolean;
}

interface ProductItem {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  material: string | null;
  finish: string | null;
  length_mm: number | null;
  width_mm: number | null;
  height_mm: number | null;
  tolerance_mm: number | string | null;
  status: string;
  weight_kg?: number | string | null;
  category_id: string | null;
  category_name: string | null;
  category_code: string | null;
  drawing_count: number;
  current_drawings?: {
    id: string;
    drawingNumber: string;
    title: string;
    version: string;
    isCurrent: boolean;
    sha256Checksum: string;
    fileUrl: string;
  }[];
  created_at: string;
}


interface CategoryItem {
  id: string;
  name: string;
  code: string;
  description: string | null;
  product_count: number;
}

interface CustomerItem {
  id: string;
  code: string;
  name: string;
  contact_email: string | null;
  phone: string | null;
  order_count: number;
  status?: string;
}

interface OrderItem {
  sales_order_number?: string | null;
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
    stageTasks?: { id:string; stage:string; plannedDate:string; assignedTo:string; delayReason:string|null }[];
  }[];
  created_at: string;
}

export function DashboardShell({
  initialTab = "overview",
}: {
  initialTab?: "overview" | "team" | "company" | "floors" | "products" | "orders" | "inline_qc" | "midline_qc" | "rework" | "final_qc" | "reports" | "launch";
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<"overview" | "team" | "company" | "floors" | "products" | "orders" | "inline_qc" | "midline_qc" | "rework" | "final_qc" | "reports" | "launch">(initialTab);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [tenants, setTenants] = useState<TenantItem[]>([]);
  const [showImport, setShowImport] = useState(false);
  const [allFloors, setFloors] = useState<FloorItem[]>([]);
  // A floor that is switched off stays on old records but cannot be chosen any more.
  const floors = useMemo(() => allFloors.filter((f) => f.status !== "inactive"), [allFloors]);
  const [company, setCompany] = useState<CompanyDetails | null>(null);
  const [teamMembers, setTeamMembers] = useState<UserMember[]>([]);
  const [availableRoles, setAvailableRoles] = useState<RoleDefinitionItem[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [categoryOpen, setCategoryOpen] = useState<CategoryItem | null>(null);
  const [productTotal, setProductTotal] = useState(0);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [showAddCategory, setShowAddCategory] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [categoryCode, setCategoryCode] = useState("");
  const [categoryError, setCategoryError] = useState("");
  const [savingCategory, setSavingCategory] = useState(false);
  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [showAddCustomer, setShowAddCustomer] = useState(false);
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [customerError, setCustomerError] = useState("");
  const [orders, setOrders] = useState<OrderItem[]>([]);
  const [orderOpen, setOrderOpen] = useState<string | null>(null);
  const [productOpen, setProductOpen] = useState<ProductItem | null>(null);
  const [orderTotal, setOrderTotal] = useState(0);
  const [orderCounts, setOrderCounts] = useState<Record<string, number>>({});
  const [loadingList, setLoadingList] = useState(false);
  const [loading, setLoading] = useState(true);
  const [switchingTenant, setSwitchingTenant] = useState(false);

  // Toast
  const [toastMessage, setToastMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Search & Filter
  const [userSearch, setUserSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("ALL");
  const [productSearch, setProductSearch] = useState("");
  const [orderSearch, setOrderSearch] = useState("");

  // Add Floor Modal
  const [showAddFloor, setShowAddFloor] = useState(false);
  const [newFloorName, setNewFloorName] = useState("");
  const [newFloorCode, setNewFloorCode] = useState("");
  const [newFloorDesc, setNewFloorDesc] = useState("");
  const [floorError, setFloorError] = useState<string | null>(null);
  const [addingFloor, setAddingFloor] = useState(false);

  // Add Department Modal
  const [showAddDept, setShowAddDept] = useState(false);
  const [targetFloorId, setTargetFloorId] = useState<string>("");
  const [newDeptName, setNewDeptName] = useState("");
  const [newDeptCode, setNewDeptCode] = useState("");
  const [newDeptDesc, setNewDeptDesc] = useState("");
  const [deptError, setDeptError] = useState<string | null>(null);
  const [addingDept, setAddingDept] = useState(false);

  // Invite User Modal
  const [givenPassword, setGivenPassword] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteFullName, setInviteFullName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [invitePhone, setInvitePhone] = useState("");
  const [invitePassword, setInvitePassword] = useState("");
  const [inviteRoleId, setInviteRoleId] = useState("QA_INSPECTOR");
  const [inviteFloorIds, setInviteFloorIds] = useState<string[]>([]);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [invitingUser, setInvitingUser] = useState(false);

  // Edit User Modal
  const [editingUser, setEditingUser] = useState<UserMember | null>(null);
  const [editRoleId, setEditRoleId] = useState("");
  const [editStatus, setEditStatus] = useState<"active" | "suspended" | "inactive">("active");
  const [editFloorIds, setEditFloorIds] = useState<string[]>([]);
  const [savingUser, setSavingUser] = useState(false);
  const [editUserError, setEditUserError] = useState("");

  // Company Profile Form
  const [companyName, setCompanyName] = useState("");
  const [companyWatermark, setCompanyWatermark] = useState("");
  const [companyPhone, setCompanyPhone] = useState("");
  const [companyEmail, setCompanyEmail] = useState("");
  const [companyAddress, setCompanyAddress] = useState("");
  const [savingCompany, setSavingCompany] = useState(false);

  // Add Product Modal
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [newProdSku, setNewProdSku] = useState("");
  const [newProdName, setNewProdName] = useState("");
  const [newProdCatId, setNewProdCatId] = useState("");
  const [newProdMaterial, setNewProdMaterial] = useState("");
  const [newProdFinish, setNewProdFinish] = useState("");
  const [newProdLength, setNewProdLength] = useState("");
  const [newProdWidth, setNewProdWidth] = useState("");
  const [newProdHeight, setNewProdHeight] = useState("");
  const [newProdTolerance, setNewProdTolerance] = useState("");
  const [newProdDesc, setNewProdDesc] = useState("");
  const [addingProduct, setAddingProduct] = useState(false);
  const [productError, setProductError] = useState<string | null>(null);

  // CAD Drawings Drawer/Modal
  const [selectedProductForCad, setSelectedProductForCad] = useState<ProductItem | null>(null);

  // Add Order Modal
  const [showAddOrder, setShowAddOrder] = useState(false);
  const [orderCustId, setOrderCustId] = useState("");
  const [orderNum, setOrderNum] = useState("");
  const [orderTargetDate, setOrderTargetDate] = useState("");
  const [orderSales, setOrderSales] = useState(""), [orderStart, setOrderStart] = useState(""), [newProdSpecs, setNewProdSpecs] = useState("");
  const [stageDates,setStageDates]=useState<Record<string,string>>({assembly_fit:"",polishing:"",packing:"",dispatch:""});
  const [stageAssignees,setStageAssignees]=useState<Record<string,string>>({assembly_fit:"",polishing:"",packing:"",dispatch:""});
  const [orderAssignees,setOrderAssignees]=useState<{id:string;full_name:string;role_id:string}[]>([]);
  const [editingStageTask,setEditingStageTask]=useState<{id:string;stage:string;plannedDate:string;assignedTo:string;lot?:string;allLots?:boolean;hasLots?:boolean}|null>(null);
  const [stageEditReason,setStageEditReason]=useState("");
  const [orderPriority, setOrderPriority] = useState<"standard" | "rush" | "urgent">("standard");
  const [orderNotes, setOrderNotes] = useState("");
  const [orderItemsInput, setOrderItemsInput] = useState<{ productId: string; quantity: number; lotSize?: number; batch: string; routing: RoutingFieldsValue }[]>([]);
  const [addingOrder, setAddingOrder] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const editingStageTaskId=editingStageTask?.id;
  useEffect(()=>{
    if(!showAddOrder&&!editingStageTaskId)return;
    fetch("/api/orders/assignees").then(r=>r.json()).then(data=>setOrderAssignees(data.assignees||[])).catch(()=>{});
  },[showAddOrder,editingStageTaskId]);

  // Unified Dashboard Analytics, Task Queue & Quick Inspection Modal
  const [dashTab, setDashTab] = useState<"overview" | "analytics" | "tasks">("tasks");
  const [dashReport, setDashReport] = useState<{
    kpis?: { orders?: Record<string, number> };
    stageMetrics?: StageMetricItem[];
    topDefectCategories?: { defect_category: string; count: number }[];
    recentInspections?: { id: string; inspection_number: string; stage: string; status: string; sku: string; order_number: string; inspected_quantity: number; accepted_quantity: number }[];
  } | null>(null);
  const [opsTasks, setOpsTasks] = useState<AssignedWork | null>(null);
  const [opsError, setOpsError] = useState(false);
  const [showQuickInspection, setShowQuickInspection] = useState(false);
  const [quickStage, setQuickStage] = useState<"inline" | "midline" | "final" | "raw_material" | "component" | "white_goods">("inline");
  const [quickOrderItemKey, setQuickOrderItemKey] = useState("");
  const [quickFloorId, setQuickFloorId] = useState("");
  const [quickQty, setQuickQty] = useState("5");
  const [quickReason, setQuickReason] = useState("");
  const [creatingQuickInsp, setCreatingQuickInsp] = useState(false);
  const [quickInspError, setQuickInspError] = useState<string | null>(null), [quickInspector, setQuickInspector] = useState("");

  const showToast = (type: "success" | "error", text: string) => {
    setToastMessage({ type, text });
    setTimeout(() => setToastMessage(null), 4000);
  };

  // Long lists arrive one page at a time. Other screens only need the totals, so they ask for a single row.
  const listRequest = useRef({ products: 0, orders: 0 });
  const loadProducts = useCallback(async (offset = 0) => {
    const ticket = ++listRequest.current.products, onScreen = activeTab === "products";
    if (onScreen) setLoadingList(true);
    try {
      const res = await fetch(`/api/products?${new URLSearchParams({ q: onScreen ? productSearch : "", ...(onScreen && categoryFilter !== "ALL" ? { category: categoryFilter } : {}), limit: onScreen ? "50" : "1", offset: String(offset) })}`, { cache: "no-store" });
      if (ticket !== listRequest.current.products) return;
      if (!res.ok) throw new Error();
      const data = await res.json();
      setProducts(current => offset ? [...current, ...data.products.filter((p: ProductItem) => !current.some(c => c.id === p.id))] : data.products); setProductTotal(data.total);
    } catch { if (onScreen) showToast("error", "Products could not be loaded. Try again."); } finally { if (onScreen) setLoadingList(false); }
  }, [activeTab, productSearch, categoryFilter]);
  const loadOrders = useCallback(async (offset = 0) => {
    const ticket = ++listRequest.current.orders, onScreen = activeTab === "orders";
    if (onScreen) setLoadingList(true);
    try {
      const res = await fetch(`/api/orders?${new URLSearchParams({ q: onScreen ? orderSearch : "", limit: onScreen ? "50" : "1", offset: String(offset) })}`, { cache: "no-store" });
      if (ticket !== listRequest.current.orders) return;
      if (!res.ok) throw new Error();
      const data = await res.json();
      setOrders(current => offset ? [...current, ...data.orders.filter((o: OrderItem) => !current.some(c => c.id === o.id))] : data.orders); setOrderTotal(data.total); setOrderCounts(data.counts);
    } catch { if (onScreen) showToast("error", "Orders could not be loaded. Try again."); } finally { if (onScreen) setLoadingList(false); }
  }, [activeTab, orderSearch]);
  const showAllLots = async (id: string) => {
    const res = await fetch(`/api/orders?id=${id}`, { cache: "no-store" });
    if (!res.ok) return showToast("error", "The lots could not be loaded. Try again.");
    const full = (await res.json()).orders[0] as OrderItem | undefined;
    if (full) setOrders(current => current.map(o => o.id === id ? full : o));
  };

  const loadData = async () => {
    try {
      const res = await fetch("/api/auth/me");
      if (!res.ok) {
        if (res.status === 401) {
          if (typeof document !== "undefined") {
            document.cookie = "qa_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:01 GMT;";
          }
          if (typeof window !== "undefined") {
            window.location.href = "/login";
          } else {
            router.push("/login");
          }
          return;
        }
        showToast("error", "Failed to retrieve user session. Please check connection.");
        setLoading(false);
        return;
      }
      const data = await res.json();
      setUser(data.user);
      setGivenPassword(!!data.givenPassword); setTenants(data.availableTenants || []);

      // Ask only for what this role may see.
      const allowed = (p: string) => !!data.user?.isSuperAdmin || hasPermission(data.user?.roleId || "", p);
      const none = { ok: false, status: 403, json: async () => ({}) } as Response;
      const [compRes, floorRes, usersRes, rolesRes, catRes, custRes] = await Promise.all([
        fetch("/api/company"),
        fetch("/api/floors"),
        allowed("company:manage_users") ? fetch("/api/users") : none,
        allowed("company:manage_users") ? fetch("/api/roles") : none,
        fetch("/api/categories"),
        allowed("customers:read") ? fetch("/api/customers") : none,
      ]);

      if (compRes.ok) {
        const compData = await compRes.json();
        setCompany(compData.company);
        setCompanyName(compData.company.name || "");
        setCompanyWatermark(compData.company.watermark_text || "");
        setCompanyPhone(compData.company.phone || "");
        setCompanyEmail(compData.company.email || "");
        setCompanyAddress(compData.company.address || "");
      }

      if (floorRes.ok) {
        const floorData = await floorRes.json();
        setFloors(floorData.floors || []);
        if (floorData.floors?.length > 0 && !targetFloorId) {
          setTargetFloorId(floorData.floors[0].id);
        }
      }

      if (usersRes.ok) {
        const usersData = await usersRes.json();
        setTeamMembers(usersData.users || []);
      }

      if (rolesRes.ok) {
        const rolesData = await rolesRes.json();
        setAvailableRoles(rolesData.roles || []);
      }

      if (catRes.ok) {
        const catData = await catRes.json();
        setCategories(catData.categories || []);
        if (catData.categories?.length > 0 && !newProdCatId) {
          setNewProdCatId(catData.categories[0].id);
        }
      }

      if (custRes.ok) {
        const custData = await custRes.json();
        setCustomers(custData.customers || []);
        if (custData.customers?.length > 0 && !orderCustId) {
          setOrderCustId(custData.customers[0].id);
        }
      }

      if (allowed("products:read")) void loadProducts();
      if (allowed("orders:read")) void loadOrders();

      const [repRes, opsRes] = await Promise.all([
        allowed("reports:view_all") || allowed("reports:read_all") ? fetch("/api/reports/dashboard").catch(() => null) : null,
        fetch("/api/operations?view=tasks").catch(() => null),
      ]);
      if (repRes && repRes.ok) {
        setDashReport(await repRes.json());
      }
      if (opsRes && opsRes.ok) {
        setOpsTasks(await opsRes.json());
        setOpsError(false);
      } else {
        // 401 and 403 mean this role has no assigned work, not that loading failed.
        setOpsError(!opsRes || ![401, 403].includes(opsRes.status));
      }
    } catch (err) {
      console.error("Dashboard data load error:", err);
      showToast("error", "Network error while loading workspace data.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useOpenNew("new_order", () => setShowAddOrder(true));
  useOpenNew("new_product", () => setShowAddProduct(true));
  useOpenNew("new_inspection", () => setShowQuickInspection(true));
  // /orders?order=<id> opens that order for editing, and /orders?q= starts a search.
  useEffect(() => {
    const url = new URL(window.location.href), order = url.searchParams.get("order"), q = url.searchParams.get("q");
    if (initialTab !== "orders" || (!order && !q)) return;
    if (order) setOrderOpen(order);
    if (q) setOrderSearch(q);
    url.searchParams.delete("order"); url.searchParams.delete("q"); window.history.replaceState(window.history.state, "", url);
  }, [initialTab]);

  // A link such as /products?product=<id> opens that product's drawings, wherever it sits in the list.
  useEffect(() => {
    const url = new URL(window.location.href), id = url.searchParams.get("product");
    if (!id) return;
    url.searchParams.delete("product"); window.history.replaceState(window.history.state, "", url);
    fetch(`/api/products?${new URLSearchParams({ id })}`).then(async (r) => { const found = r.ok && (await r.json()).products[0]; if (found) setSelectedProductForCad(found); }).catch(() => {});
  }, []);
  const mayReadProducts = !!user && (user.isSuperAdmin || hasPermission(user.roleId, "products:read")), mayReadOrders = !!user && (user.isSuperAdmin || hasPermission(user.roleId, "orders:read"));
  useEffect(() => { if (activeTab !== "products" || !mayReadProducts) return; const t = setTimeout(() => void loadProducts(), 250); return () => clearTimeout(t); }, [activeTab, mayReadProducts, loadProducts]);
  useEffect(() => { if (activeTab !== "orders" || !mayReadOrders) return; const t = setTimeout(() => void loadOrders(), 250); return () => clearTimeout(t); }, [activeTab, mayReadOrders, loadOrders]);

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    if (typeof window !== "undefined") {
      window.location.href = "/login";
    } else {
      router.push("/login");
      router.refresh();
    }
  };

  const handleSwitchTenant = async (targetTenantId: string) => {
    if (targetTenantId === user?.tenantId) return;
    setSwitchingTenant(true);
    try {
      const res = await fetch("/api/auth/switch-tenant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetTenantId }),
      });
      if (res.ok) {
        await loadData();
        showToast("success", "Tenant context switched successfully.");
      }
    } finally {
      setSwitchingTenant(false);
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setCategoryError("");
    setSavingCategory(true);
    try {
      const res = await fetch("/api/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: categoryName.trim(), code: categoryCode.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCategoryError(data.error || "Could not create category.");
        return;
      }
      setCategories(prev => [...prev, { ...data.category, product_count: 0 }].sort((a, b) => a.name.localeCompare(b.name)));
      setNewProdCatId(data.category.id);
      setCategoryName("");
      setCategoryCode("");
      setShowAddCategory(false);
      showToast("success", `Category '${data.category.name}' created.`);
    } catch {
      setCategoryError("Could not create category. Please try again.");
    } finally {
      setSavingCategory(false);
    }
  };

  const handleSaveMember = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editingUser) return;
    const fd = new FormData(e.currentTarget), name = String(fd.get("fullName") || "").trim(), phone = String(fd.get("phone") || "").trim();
    const memberChanges = { ...(name !== editingUser.full_name ? { fullName: name } : {}), ...(phone !== (editingUser.phone || "") ? { phone } : {}) };
    setSavingUser(true); setEditUserError("");
    try {
      const res = await fetch(`/api/users/${editingUser.id}`, { method:"PATCH", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({roleId:editRoleId,status:editStatus,floorIds:editFloorIds,...memberChanges}) });
      const data = await res.json();
      if (!res.ok) {setEditUserError(data.error || "Could not update member.");return;}
      setEditingUser(null);showToast("success","Member updated.");await loadData();
    } catch {setEditUserError("Could not update member.");} finally {setSavingUser(false);}
  };

  const handleInviteMember = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setInviteError(null);
    setInvitingUser(true);
    try {
      const res = await fetch("/api/users", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName: inviteFullName.trim(), email: inviteEmail.trim(), phone: invitePhone.trim() || undefined, roleId: inviteRoleId,
          initialPassword: invitePassword, floorIds: inviteFloorIds }) });
      const data = await res.json();
      if (!res.ok) { setInviteError(data.error || "Could not add member."); return; }
      setShowInviteModal(false);
      setInviteFullName(""); setInviteEmail(""); setInvitePhone(""); setInvitePassword(""); setInviteFloorIds([]);
      setInviteRoleId("QA_INSPECTOR");
      showToast("success", "Member added to the company.");
      await loadData();
    } catch {
      setInviteError("Could not add member. Please try again.");
    } finally { setInvitingUser(false); }
  };

  // Create Product
  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setProductError(null);
    setAddingProduct(true);

    try {
      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: newProdSku,
          name: newProdName,
          categoryId: newProdCatId || undefined,
          material: newProdMaterial,
          finish: newProdFinish,
          lengthMm: newProdLength?Number(newProdLength):undefined,
          widthMm: newProdWidth?Number(newProdWidth):undefined,
          heightMm: newProdHeight?Number(newProdHeight):undefined,
          toleranceMm: newProdTolerance?Number(newProdTolerance):undefined,
          description: newProdDesc || undefined,
          constructionSpecs: newProdSpecs.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setProductError(data.error || "Failed to create product");
        return;
      }

      setNewProdSku("");
      setNewProdName("");
      setNewProdDesc(""); setNewProdSpecs("");
      setNewProdMaterial("");setNewProdFinish("");setNewProdLength("");setNewProdWidth("");setNewProdHeight("");setNewProdTolerance("");
      setShowAddProduct(false);
      showToast("success", `Product '${data.product.sku}' registered in master catalog.`);

      await loadProducts();
    } catch {
      setProductError("Error communicating with server.");
    } finally {
      setAddingProduct(false);
    }
  };

  // Update Company Profile Settings
  const handleSaveCompanySettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCompany(true);
    try {
      const res = await fetch("/api/company", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: companyName,
          watermarkText: companyWatermark,
          address: companyAddress,
          phone: companyPhone,
          email: companyEmail,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast("error", data.error || "Failed to update company settings");
        return;
      }
      setCompany(data.company);
      showToast("success", "Company profile and watermark settings updated.");
    } catch {
      showToast("error", "Error saving company profile.");
    } finally {
      setSavingCompany(false);
    }
  };

  // Create Production Order
  const handleCreateCustomer = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (savingCustomer) return;
    const form = new FormData(e.currentTarget);
    setCustomerError("");
    setSavingCustomer(true);
    try {
      const res = await fetch("/api/customers", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: String(form.get("code") || "").trim(),
          name: String(form.get("name") || "").trim(),
          contactEmail: String(form.get("contactEmail") || "").trim() || undefined,
          phone: String(form.get("phone") || "").trim() || undefined,
          address: String(form.get("address") || "").trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.customer) {
        setCustomerError(data.error || "Could not create customer.");
        return;
      }
      const customer: CustomerItem = { ...data.customer, order_count: 0 };
      setCustomers(prev => [...prev.filter(c => c.id !== customer.id), customer].sort((a,b) => a.name.localeCompare(b.name)));
      setOrderCustId(customer.id);
      setShowAddCustomer(false);
      showToast("success", "Customer created and selected.");
    } catch {
      setCustomerError("Could not create customer. Please try again.");
    } finally { setSavingCustomer(false); }
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setOrderError(null);
    setAddingOrder(true);

    if (orderItemsInput.length === 0) {
      setOrderError("Please add at least one product item to this order.");
      setAddingOrder(false);
      return;
    }

    try {
      const hasPolishing=orderItemsInput.some(item=>needsPolishing(item.routing));
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: orderCustId || undefined,
          orderNumber: orderNum,
          salesOrderNumber: orderSales.trim() || undefined,
          productionStartDate: orderStart || undefined,
          targetDispatchDate: orderTargetDate,
          stageDates:{...stageDates,dispatch:orderTargetDate,polishing:hasPolishing?stageDates.polishing:undefined},
          stageAssignees:{...stageAssignees,polishing:hasPolishing?stageAssignees.polishing:undefined},
          priority: orderPriority,
          notes: orderNotes || undefined,
          items: orderItemsInput.map((item) => ({
            productId: item.productId,
            orderedQuantity: Number(item.quantity),
            lotSize: item.lotSize || undefined,
            batchNumber: item.batch || undefined,
            routing: item.routing,
          })),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setOrderError(data.error || "Failed to create order");
        return;
      }

      setOrderNum(""); setOrderSales(""); setOrderStart("");
      setOrderNotes("");
      setOrderItemsInput([]);
      setStageDates({assembly_fit:"",polishing:"",packing:"",dispatch:""});
      setStageAssignees({assembly_fit:"",polishing:"",packing:"",dispatch:""});
      setShowAddOrder(false);
      showToast("success", `Production Order '${data.order.order_number}' scheduled.`);

      await loadOrders();
    } catch {
      setOrderError("Error communicating with server.");
    } finally {
      setAddingOrder(false);
    }
  };

  const saveStageTask = async (e:React.FormEvent) => {
    e.preventDefault();
    if (!editingStageTask) return;
    setOrderError(null);
    try {
      const res=await fetch(`/api/orders/stage-tasks/${editingStageTask.id}`,{method:"PATCH",
        headers:{"Content-Type":"application/json"},body:JSON.stringify({plannedDate:editingStageTask.plannedDate,
          assignedTo:editingStageTask.assignedTo,delayReason:stageEditReason,allLots:editingStageTask.allLots||undefined})});
      const data=await res.json();
      if(!res.ok){setOrderError(data.error||"Could not update stage task.");return;}
      setEditingStageTask(null);setStageEditReason("");showToast("success","Stage schedule updated.");
      await loadOrders();
    }catch{setOrderError("Could not update stage task.");}
  };

  const handleQuickCreateInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    setQuickInspError(null);
    if (!quickOrderItemKey) {
      setQuickInspError("Select an order and product line.");
      return;
    }
    const [orderId, orderItemId] = quickOrderItemKey.split("::");
    setCreatingQuickInsp(true);
    try {
      const res = await fetch("/api/qc/inspections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: quickStage,
          orderId,
          orderItemId,
          floorId: quickFloorId || undefined,
          inspectorId: quickInspector || undefined,
          inspectedQuantity: quickStage === "inline" ? undefined : Number(quickQty) || 5,
          samplingRuleType: quickStage === "inline" ? "fixed_quantity" : "manual",
          samplingReason: quickStage === "inline" ? undefined : quickReason || "Dashboard quick inspection",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setQuickInspError(data.error || "Could not start inspection.");
        return;
      }
      setShowQuickInspection(false);
      showToast("success", quickInspector ? `${data.inspection.inspection_number} is assigned. The inspector has been told.` : `Inspection ${data.inspection.inspection_number} started.`);
      if (quickInspector) return;
      router.push(`/qc/inspection/${data.inspection.id}`);
    } catch {
      setQuickInspError("Network error starting inspection.");
    } finally {
      setCreatingQuickInsp(false);
    }
  };

  const roleHome = (() => {
    const role = user?.roleId;
    if (user?.isSuperAdmin || role === "PLATFORM_SUPER_ADMIN") return {
      title: "Platform administration",
      summary: "Manage tenant access and monitor platform operations.",
      actions: [
        { title: "Companies", text: "Add companies, set storage, switch one off", href: "/companies", icon: Building2 },
        { title: "Security settings", text: "Review platform security controls", href: "/settings/security", icon: Lock },
      ],
      metrics: [["Company workspace", company?.name || user?.tenantName || "Platform"], ["Your access", "Platform administrator"]],
    };
    if (role === "COMPANY_ADMIN") return {
      title: "Administration home",
      summary: "Set up people, products, and production orders for your factory.",
      actions: [
        { title: "Production orders", text: "Create and track customer orders", href: "/orders", icon: ClipboardCheck },
        { title: "Product catalog", text: "Manage products, dimensions, and drawings", href: "/products", icon: Package },
        { title: "Team and access", text: "Invite staff and assign roles", href: "/team", icon: Users },
        { title: "Factory setup", text: "Manage floors and departments", href: "/floors", icon: Layers },
      ],
      metrics: [["Products", productTotal], ["Orders", orderTotal], ["Factory floors", floors.length], ["Team members", teamMembers.length]],
    };
    if (role === "QA_MANAGER") return {
      title: "Senior QC home",
      summary: "Review quality issues, control inspection standards, and keep production moving.",
      actions: [
        { title: "Quality cases and CAPA", text: "Review complaints, corrective actions, and trends", href: "/quality", icon: AlertTriangle },
        { title: "Final QC review", text: "Review finished product and dispatch readiness", href: "/workspace/final_qc", icon: ShieldCheck },
        { title: "Inspection standards", text: "Manage checklist and sampling setup", href: "/qc/config", icon: Sliders },
        { title: "Quality reports", text: "Review inspection performance and trends", href: "/workspace/reports", icon: BarChart3 },
      ],
      metrics: [["Orders in view", orderTotal], ["Products in scope", productTotal], ["Quality role", "Senior review"]],
    };
    if (role === "QA_INSPECTOR") return {
      title: "Inspector home",
      summary: "Open your inspection work, record results, and attach clear evidence.",
      actions: [
        { title: "Start inline inspection", text: "Record first piece and line checks", href: "/qc/inline", icon: ClipboardCheck },
        { title: "Midline inspection", text: "Check production at its required milestone", href: "/workspace/midline_qc", icon: CheckCircle2 },
        { title: "Test results", text: "Enter measurements and functional checks", href: "/qc/tests", icon: FileSpreadsheet },
        { title: "Report a complaint", text: "Capture a defect with photo evidence", href: "/complaints", icon: AlertTriangle },
      ],
      metrics: [["Assigned orders", orderTotal], ["Products available", productTotal], ["Your role", "Quality inspector"]],
    };
    if (role === "PRODUCTION_SUPERVISOR") return {
      title: "Production supervisor home",
      summary: "Follow floor work, resolve rework, and check order readiness.",
      actions: [
        { title: "Production orders", text: "See order priorities and progress", href: "/orders", icon: ClipboardCheck },
        { title: "Rework queue", text: "Update assigned repair work", href: "/workspace/rework", icon: Wrench },
        { title: "Manufacturing flow", text: "Review stage progress and handoffs", href: "/manufacturing", icon: Layers },
        { title: "Dispatch status", text: "Check cleared work and shipments", href: "/operations", icon: Truck },
      ],
      metrics: [["Visible orders", orderTotal], ["Products in scope", productTotal], ["Your role", "Production supervisor"]],
    };
    if (role === "PRODUCTION_STAFF") return {
      title: "My repairs",
      summary: "See the repairs given to you, finish them, and photograph the result.",
      actions: [
        { title: "Repairs", text: "Start, photograph and finish your repairs", href: "/workspace/rework", icon: Wrench },
        { title: "Report a problem", text: "Describe it and add photos", href: "/complaints?modal=new_complaint", icon: AlertTriangle },
      ],
      metrics: [["Your work", "Repairs assigned to you"], ["Your access", "Production staff"]],
    };
    if (role === "EMPLOYEE_REPORTER") return {
      title: "Team member home",
      summary: "Report a product or workplace quality concern and follow its status.",
      actions: [
        { title: "Report a quality issue", text: "Describe the issue and add photos", href: "/complaints?modal=new_complaint", icon: AlertTriangle },
        { title: "My reported issues", text: "Review the complaint workspace", href: "/complaints", icon: FileText },
      ],
      metrics: [["Available task", "Submit a concern"], ["Your access", "Employee reporter"]],
    };
    return {
      title: role === "AUDITOR" ? "Audit and reports home" : "Workspace home",
      summary: role === "AUDITOR" ? "Review approved quality records and reports for your company." : "Open the work available to your account.",
      actions: [
        { title: "Quality reports", text: "Review available quality summaries", href: "/workspace/reports", icon: BarChart3 },
        { title: "Quality records", text: "Review cases and inspection history", href: "/quality", icon: FileText },
        { title: "Production orders", text: "View order records", href: "/orders", icon: ClipboardCheck },
      ],
      metrics: [["Orders in view", orderTotal], ["Products in view", productTotal], ["Your role", role || "Workspace user"]],
    };
  })();

  if (loading) {
    return (
      <div className="min-h-screen bg-qa-bg flex items-center justify-center">
        <div className="flex items-center gap-3 text-qa-navy font-medium">
          <RefreshCw className="w-5 h-5 animate-spin text-qa-accent" />
          <span>Loading workspace...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-qa-bg flex flex-col font-sans">
      {/* Toast Alert */}
      {toastMessage && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-lg shadow-lg flex items-center gap-2.5 text-sm font-semibold transition ${
            toastMessage.type === "success"
              ? "bg-qa-navy text-white border-l-4 border-qa-success"
              : "bg-red-900 text-white border-l-4 border-red-500"
          }`}
        >
          {toastMessage.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-red-400" />
          )}
          <span>{toastMessage.text}</span>
        </div>
      )}

      <WorkspaceFrame ownPasswordNeeded={givenPassword} profile={user} tenants={tenants} onSwitch={handleSwitchTenant}
        switching={switchingTenant} onLogout={handleLogout}>
        <main className="min-w-0 space-y-6">
      {/* UAT Safe Mode Banner */}
      {(company?.code === "NOBLE_UAT" || user?.tenantName?.includes("UAT")) && (
        <div className="bg-amber-500/15 border-b border-amber-500/30 text-amber-950 px-4 py-2 text-xs font-medium flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <span className="bg-amber-500 text-slate-900 font-bold px-1.5 py-0.5 rounded text-[10px] tracking-wider uppercase">
              🧪 Safe Live UAT Mode
            </span>
            <span>
              <strong>UAT Simulation Lab Active.</strong> All inspections, defect records, and approvals are strictly isolated from commercial production.
            </span>
          </div>
          <button
            type="button"
            onClick={async () => {
              if (confirm("Reset UAT Simulation Environment to clean baseline test records?")) {
                try {
                  const res = await fetch("/api/system/uat/cleanup", { method: "POST" });
                  if (res.ok) {
                    showToast("success", "UAT Environment reset to clean baseline.");
                    await loadData();
                  } else {
                    const data = await res.json();
                    showToast("error", data.error || "Failed to reset UAT environment.");
                  }
                } catch {
                  showToast("error", "Network error during UAT reset.");
                }
              }
            }}
            className="text-xs font-bold text-amber-900 hover:text-black underline flex items-center gap-1 cursor-pointer bg-amber-100 hover:bg-amber-200 px-2 py-1 rounded border border-amber-300 transition"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Test Data</span>
          </button>
        </div>
      )}


          {/* TAB: INLINE QC (FIRST-5 PIECES PROTOCOL) */}
          {activeTab === "inline_qc" && (
            <LineQC key="inline" stage="inline" user={user} floors={floors}/>
          )}
          {/* TAB: MIDLINE QC (CONFIGURABLE SAMPLING - MILESTONE 7) */}
          {activeTab === "midline_qc" && (
            <LineQC key="midline" stage="midline" user={user} floors={floors}/>
          )}
          {/* TAB: REWORK & REJECTIONS (MILESTONE 6) */}
          {activeTab === "rework" && (
            <ReworkModule
              userRole={user?.roleId}
              userId={user?.userId}
              companyName={company?.name || user?.tenantName || undefined}
            />
          )}

          {/* TAB: FINAL QC & DISPATCH CLEARANCE (MILESTONE 8) */}
          {activeTab === "final_qc" && (
            <FinalQCModule
              user={user}
              floors={floors}
              showToast={showToast}
              onRefreshOrders={loadData}
            />
          )}

          {/* TAB: QUALITY REPORTS & ANALYTICS (MILESTONE 9) */}
          {activeTab === "reports" && (
            <ReportingModule
              user={user}
              showToast={showToast}
              companyName={company?.name || user?.tenantName || undefined}
              watermarkText={company?.watermark_text || undefined}
            />
          )}

          {/* TAB: PRODUCTION LAUNCH & SECURITY (MILESTONE 10) */}
          {activeTab === "launch" && (
            <LaunchCenterModule
              tenantName={company?.name || user?.tenantName || "Your company"}
              userRole={user?.roleId || "QA_MANAGER"}
              signerDefaultName={user?.fullName || ""}
            />
          )}

          {/* TAB: PRODUCTS & CAD MASTER */}
          {activeTab === "products" && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm">
                <div>
                  <h1 className="text-2xl font-bold text-qa-navy tracking-tight">Products and drawings</h1>
                  <p className="text-sm text-qa-muted mt-1">
                    Manage products, specifications, dimensional tolerances, and CAD blueprints.
                  </p>
                </div>
                {hasPermission(user?.roleId || "", "products:manage") && <div className="flex flex-wrap gap-2"><button type="button" onClick={() => setShowImport(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-qa-border bg-white text-sm font-medium">
                  <FileSpreadsheet className="w-4 h-4" /><span>Import from Excel</span></button><button
                  onClick={() => setShowAddProduct(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-qa-navy hover:bg-qa-blue text-white text-sm font-medium shadow-sm transition self-start sm:self-auto"
                >
                  <Plus className="w-4 h-4" />
                  <span>Register Product</span>
                </button></div>}
              </div>

              <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
                <div className="flex-1 min-w-0">
                  <label htmlFor="product-category-filter" className="block text-xs font-semibold text-qa-navy mb-1">Product category</label>
                  <select id="product-category-filter" value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}
                    className="w-full bg-qa-surface border border-qa-border rounded-lg px-3 py-2 text-sm">
                    <option value="ALL">All categories</option>
                    <option value="NONE">Uncategorized</option>
                    {categories.map(c => <option key={c.id} value={c.id}>{c.name} ({c.code})</option>)}
                  </select>
                </div>
                {hasPermission(user?.roleId || "", "products:manage") && <button type="button"
                  onClick={() => { setCategoryError(""); setShowAddCategory(true); }}
                  className="px-4 py-2 rounded-lg border border-qa-border bg-qa-surface text-qa-navy text-sm font-semibold">
                  + Create category
                </button>}
                {hasPermission(user?.roleId || "", "products:manage") && categories.some((c) => c.id === categoryFilter) && <button type="button" className="btn" onClick={() => setCategoryOpen(categories.find((c) => c.id === categoryFilter) || null)}>Edit category</button>}
              </div>
              {/* Search Bar */}
              <div className="relative">
                <Search className="w-4 h-4 text-qa-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  placeholder="Search products by SKU, name, or material specifications..."
                  className="w-full pl-9 pr-3 py-2 bg-qa-surface border border-qa-border rounded-lg text-xs text-qa-text focus:outline-none focus:ring-1 focus:ring-qa-accent"
                />
              </div>

              {/* Products Table */}
              <div className="bg-qa-surface border border-qa-border rounded-xl shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table data-mobile-cards className="min-w-full divide-y divide-qa-border text-xs">
                    <thead className="bg-qa-bg">
                      <tr>
                        <th className="px-4 py-3 text-left font-bold text-qa-muted uppercase tracking-wider text-[11px]">SKU / Product</th>
                        <th className="px-4 py-3 text-left font-bold text-qa-muted uppercase tracking-wider text-[11px]">Category</th>
                        <th className="px-4 py-3 text-left font-bold text-qa-muted uppercase tracking-wider text-[11px]">Material & Finish</th>
                        <th className="px-4 py-3 text-left font-bold text-qa-muted uppercase tracking-wider text-[11px]">Dimensions (mm)</th>
                        <th className="px-4 py-3 text-left font-bold text-qa-muted uppercase tracking-wider text-[11px]">Tolerance</th>
                        <th className="px-4 py-3 text-left font-bold text-qa-muted uppercase tracking-wider text-[11px]">Drawing</th>
                        <th className="px-4 py-3 text-right font-bold text-qa-muted uppercase tracking-wider text-[11px]">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-qa-border">
                      {products.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-8 text-center text-qa-muted">
                            {loadingList ? "Loading products…" : "No products match your criteria."}
                          </td>
                        </tr>
                      ) : (
                        products.map((p) => (
                          <tr key={p.id} className="hover:bg-slate-50 transition">
                            <td data-label="Product" className="px-4 py-3">
                              <button type="button" className="row-main" onClick={() => openRecord("product", p.id)}><ProductPhoto productId={p.id} name="" decorative size="sm"/>
                                <span><strong>{p.name}</strong><small>{p.sku}{p.status !== "active" ? ", not in use" : ""}</small></span></button>
                            </td>
                            <td data-label="Category" className="px-4 py-3 whitespace-nowrap">
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                                {p.category_name || p.category_code || "Uncategorized"}
                              </span>
                            </td>
                            <td data-label="Material & finish" className="px-4 py-3">
                              <div className="font-medium text-qa-navy">{p.material || "Material not set"}</div>
                              <div className="text-[11px] text-qa-muted">{p.finish || "Finish not set"}</div>
                            </td>
                            <td data-label="Dimensions (mm)" className="px-4 py-3 whitespace-nowrap font-mono text-[11px] text-qa-navy">
                              {p.length_mm && p.width_mm && p.height_mm
                                ? `${p.length_mm} × ${p.width_mm} × ${p.height_mm}`
                                : "—"}
                            </td>
                            <td data-label="Tolerance" className="px-4 py-3 whitespace-nowrap">
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-50 text-qa-accent border border-blue-200">
                                {p.tolerance_mm==null?"Not specified":`±${Number(p.tolerance_mm).toFixed(2)} mm`}
                              </span>
                            </td>
                            <td data-label="CAD drawing" className="px-4 py-3 whitespace-nowrap">
                              {p.current_drawings && p.current_drawings.length > 0 ? (
                                <div className="flex items-center gap-1.5">
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-qa-success border border-emerald-200 font-mono text-[10px] font-bold">
                                    {p.current_drawings[0].version}
                                  </span>
                                  <span className="text-[10px] text-qa-muted font-mono" title={p.current_drawings[0].sha256Checksum}>
                                    {p.current_drawings[0].drawingNumber}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-[11px] text-amber-600 font-medium italic">No drawing</span>
                              )}
                            </td>
                            <td data-label="Actions" className="px-4 py-3 text-right whitespace-nowrap">
                              <button
                                onClick={() => setSelectedProductForCad(p)}
                                className="px-2.5 py-1 text-xs font-semibold text-qa-accent hover:text-qa-navy hover:bg-slate-100 rounded transition flex items-center gap-1 ml-auto"
                              >
                                <FileCode className="w-3.5 h-3.5" />
                                <span>Open drawing</span>
                              </button>
                              {hasPermission(user?.roleId || "", "products:manage") && <button type="button" className="btn mt-1 ml-auto block" onClick={() => setProductOpen(p)}>Edit</button>}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              {products.length < productTotal && <div className="list-more"><span>Showing {products.length.toLocaleString("en-IN")} of {productTotal.toLocaleString("en-IN")}</span><button type="button" className="btn" disabled={loadingList} onClick={() => void loadProducts(products.length)}>{loadingList ? "Loading…" : "Show more"}</button></div>}
            </div>
          )}

          {/* TAB: PRODUCTION ORDERS */}
          {activeTab === "orders" && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm">
                <div>
                  <h1 className="text-2xl font-bold text-qa-navy tracking-tight">Production Orders</h1>
                  <p className="text-sm text-qa-muted mt-1">
                    Manage customer batch orders, QC gate status, and dispatch schedules.
                  </p>
                </div>
                {hasPermission(user?.roleId || "", "orders:manage") && <div className="flex flex-wrap gap-2"><ExcelImport kind="orders" onSaved={() => void loadOrders()}/><button
                  onClick={() => {
                    if (orderItemsInput.length === 0) {
                      setOrderItemsInput([{ productId: "", quantity: 1, batch: "", routing: emptyRouting() }]);
                    }
                    setShowAddOrder(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-qa-navy hover:bg-qa-blue text-white text-sm font-medium shadow-sm transition self-start sm:self-auto"
                >
                  <Plus className="w-4 h-4" />
                  <span>New Order</span>
                </button></div>}
              </div>

              {/* Order Stats */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="bg-qa-surface p-4 rounded-xl border border-qa-border shadow-sm">
                  <div className="text-xs font-semibold text-qa-muted uppercase tracking-wider">Active Orders</div>
                  <div className="text-2xl font-bold text-qa-navy mt-1">{Object.entries(orderCounts).reduce((n,[status,count])=>["completed","cancelled","dispatched"].includes(status)?n:n+count,0)}</div>
                </div>
                <div className="bg-qa-surface p-4 rounded-xl border border-qa-border shadow-sm">
                  <div className="text-xs font-semibold text-qa-muted uppercase tracking-wider">Pending Inline QC</div>
                  <div className="text-2xl font-bold text-amber-600 mt-1">
                    {orderCounts.pending_inline_qc || 0}
                  </div>
                </div>
                <div className="bg-qa-surface p-4 rounded-xl border border-qa-border shadow-sm">
                  <div className="text-xs font-semibold text-qa-muted uppercase tracking-wider">In Production</div>
                  <div className="text-2xl font-bold text-qa-accent mt-1">
                    {orderCounts.in_production || 0}
                  </div>
                </div>
                <div className="bg-qa-surface p-4 rounded-xl border border-qa-border shadow-sm">
                  <div className="text-xs font-semibold text-qa-muted uppercase tracking-wider">Ready for Dispatch</div>
                  <div className="text-2xl font-bold text-qa-success mt-1">
                    {orderCounts.ready_for_dispatch || 0}
                  </div>
                </div>
              </div>

              <input type="search" className="search w-full" aria-label="Search orders" placeholder="Search order, customer, product or lot" value={orderSearch} onChange={(e) => setOrderSearch(e.target.value)}/>
              {/* Orders Table */}
              <div className="bg-qa-surface border border-qa-border rounded-xl shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table data-mobile-cards className="min-w-full divide-y divide-qa-border text-xs">
                    <thead className="bg-qa-bg">
                      <tr>
                        <th className="px-4 py-3 text-left font-bold text-qa-muted uppercase tracking-wider text-[11px]">Order #</th>
                        <th className="px-4 py-3 text-left font-bold text-qa-muted uppercase tracking-wider text-[11px]">Customer</th>
                        <th className="px-4 py-3 text-left font-bold text-qa-muted uppercase tracking-wider text-[11px]">Target Dispatch</th>
                        <th className="px-4 py-3 text-left font-bold text-qa-muted uppercase tracking-wider text-[11px]">Items & Batches</th>
                        <th className="px-4 py-3 text-left font-bold text-qa-muted uppercase tracking-wider text-[11px]">Priority</th>
                        <th className="px-4 py-3 text-left font-bold text-qa-muted uppercase tracking-wider text-[11px]">QC Gate Status</th>
                        <th className="px-4 py-3 text-left font-bold text-qa-muted uppercase tracking-wider text-[11px]">Stage schedule</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-qa-border">
                      {orders.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-8 text-center text-qa-muted">
                            {loadingList ? "Loading orders…" : "No production orders found."}
                          </td>
                        </tr>
                      ) : (
                        orders.map((ord) => (
                          <tr key={ord.id} className="hover:bg-slate-50 transition">
                            <td data-label="Order" className="px-4 py-3 font-mono font-bold text-qa-navy">
                              <button type="button" className="link" onClick={() => openRecord("order", ord.id)}>{ord.order_number}</button>
                              {ord.sales_order_number && <div className="text-xs font-normal text-qa-muted">Sales order {ord.sales_order_number}</div>}
                              {hasPermission(user?.roleId || "", "orders:manage") && <button type="button" className="btn mt-2 block" onClick={() => setOrderOpen(ord.id)}>Edit</button>}
                            </td>
                            <td data-label="Customer" className="px-4 py-3 font-semibold text-qa-navy">
                              {ord.customer_name || "Direct Manufacturing"}
                            </td>
                            <td data-label="Target dispatch" className="px-4 py-3 whitespace-nowrap text-qa-text">
                              {new Date(ord.target_dispatch_date).toLocaleDateString()}
                            </td>
                            <td data-label="Items & batches" className="px-4 py-3">
                              {(() => {
                                const many = ord.item_count > 3;
                                const line = (item: OrderItem["items"][number]) => <div key={item.id} className="flex items-center gap-2">
                                  <button type="button" className="row-main" onClick={() => openRecord("product", item.productId)}><ProductPhoto productId={item.productId} name="" decorative size="xs"/>
                                    <span><strong>{item.productName || item.sku}</strong><small>{item.orderedQuantity.toLocaleString("en-IN")} pieces{item.batchNumber ? `, ${item.batchNumber}` : ""}</small></span></button></div>;
                                if (!many) return <div className="space-y-1">{ord.items.map(line)}</div>;
                                const names = ord.items.filter((item, i) => ord.items.findIndex((x) => x.productId === item.productId) === i);
                                return <div className="space-y-1">{names.map((item) => <button key={item.productId} type="button" className="row-main" onClick={() => openRecord("product", item.productId)}><ProductPhoto productId={item.productId} name="" decorative size="xs"/><span><strong>{item.productName || item.sku}</strong></span></button>)}
                                  <p className="font-semibold">{ord.total_quantity.toLocaleString("en-IN")} pieces in {ord.item_count} lines</p>
                                  <details onToggle={(e) => { if (e.currentTarget.open && ord.items.length < ord.item_count) void showAllLots(ord.id); }}><summary className="link">Show them</summary>
                                    <ul className="lot-list">{ord.items.map((item) => <li key={item.id}><strong>{item.batchNumber || item.sku}</strong> {item.orderedQuantity.toLocaleString("en-IN")} pieces, {item.status.replaceAll("_", " ")}</li>)}</ul></details></div>;
                              })()}
                            </td>
                            <td data-label="Priority" className="px-4 py-3 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                  ord.priority === "urgent"
                                    ? "bg-red-50 text-qa-danger border border-red-200"
                                    : ord.priority === "rush"
                                    ? "bg-amber-50 text-qa-warning border border-amber-200"
                                    : "bg-slate-100 text-slate-700 border border-slate-200"
                                }`}
                              >
                                {ord.priority}
                              </span>
                            </td>
                            <td data-label="QC status" className="px-4 py-3 whitespace-nowrap">
                              <span className={`pill is-${ord.status === "completed" ? "ok" : ord.status === "cancelled" ? "bad" : ["on_hold","pending_inline_qc"].includes(ord.status) ? "warn" : "info"}`}>{orderLabel(ord.status)}</span>
                            </td>
                            <td data-label="Stage schedule" className="px-4 py-3">
                              {(() => {
                                const links = (item: OrderItem["items"][number], named: boolean) => (item.stageTasks||[]).map(task=>(
                                  <button key={task.id} type="button" disabled={!user?.isSuperAdmin && !hasPermission(user?.roleId || "", "orders:manage")} className="mb-1 block min-h-9 text-left text-blue-700 underline disabled:text-inherit disabled:no-underline"
                                    onClick={()=>{setOrderError(null);setStageEditReason(task.delayReason||"");
                                      setEditingStageTask({id:task.id,stage:task.stage,plannedDate:String(task.plannedDate).slice(0,10),assignedTo:task.assignedTo,
                                        lot:item.batchNumber||"",allLots:ord.items.filter(x=>x.productId===item.productId).length>1&&!named,hasLots:ord.items.filter(x=>x.productId===item.productId).length>1});}}>
                                    {named ? `${item.batchNumber || item.sku} · ` : ""}{task.stage.replaceAll("_"," ")} · {String(task.plannedDate).slice(0,10)}
                                  </button>));
                                if (ord.item_count <= 3) return ord.items.flatMap((item) => links(item, ord.items.length > 1));
                                return <>{ord.items.slice(0,1).flatMap((item) => links(item, false))}
                                  <details onToggle={(e) => { if (e.currentTarget.open && ord.items.length < ord.item_count) void showAllLots(ord.id); }}><summary className="link">Change one lot</summary><div className="lot-list">{ord.items.flatMap((item) => links(item, true))}</div></details></>;
                              })()}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              {orders.length < orderTotal && <div className="list-more"><span>Showing {orders.length.toLocaleString("en-IN")} of {orderTotal.toLocaleString("en-IN")}</span><button type="button" className="btn" disabled={loadingList} onClick={() => void loadOrders(orders.length)}>{loadingList ? "Loading…" : "Show more"}</button></div>}
            </div>
          )}

          {/* Unified Quality Overview & Task Hub */}
          {activeTab === "overview" && (() => {
            const ordSum = dashReport?.kpis?.orders || {};
            const stageData = dashReport?.stageMetrics || [];
            const recent = dashReport?.recentInspections || [];
            const orderStatusSlices = [
              { label: "Pending Inline", value: Number(ordSum.pending_inline || orderCounts.pending_inline_qc || 0), color: "#f59e0b" },
              { label: "In Production", value: Number(ordSum.in_production || orderCounts.in_production || 0), color: "#1f1f1f" },
              { label: "Ready to Dispatch", value: Number(ordSum.ready_for_dispatch || orderCounts.ready_for_dispatch || 0), color: "#10b981" },
              { label: "Dispatched / Done", value: Number((ordSum.partially_dispatched || 0) + (ordSum.completed || 0)), color: "#9a9a9a" },
            ];
            const trendPoints = recent.slice(0, 8).reverse().map((r) => ({
              label: r.inspection_number.replace(/^QC-[A-Z]+-\d{4}-/, "#"),
              value: Number(r.inspected_quantity || 0),
            }));
            const totalPendingTasks = opsTasks ? homeTasks(opsTasks).length : 0;
            const quickWorkflows = roleHome.actions.filter(item => canOpenWorkspace(item.href.split("?")[0], user?.roleId || "") || (user?.isSuperAdmin && item.href === "/team"));
            const canOrder = hasPermission(user?.roleId || "", "orders:manage") || user?.isSuperAdmin;
            const canInspect = hasPermission(user?.roleId || "", "qc:create") || hasPermission(user?.roleId || "", "qc:create_assigned") || user?.isSuperAdmin;
            const canProd = hasPermission(user?.roleId || "", "products:manage") || user?.isSuperAdmin;

            return (
              <div className="space-y-4">
                {/* Command Header + One-Click Quick Data Entry */}
                <section className="overview-intro is-compact">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="overview-eyebrow"><ShieldCheck size={14}/> {user?.roleId?.replaceAll("_", " ") || "Quality operations"}</div>
                      <h1>{roleHome.title}</h1>
                      <p>Welcome{user?.fullName ? `, ${user.fullName.split(" ")[0]}` : ""}. {roleHome.summary}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {canOrder && (
                        <button type="button" onClick={() => setShowAddOrder(true)}
                          className="inline-flex min-h-9 items-center gap-1.5 bg-qa-navy px-3 py-1.5 text-xs font-semibold text-white">
                          <Plus className="h-3.5 w-3.5" /><span>New Order</span>
                        </button>
                      )}
                      {canInspect && (
                        <button type="button" onClick={() => setShowQuickInspection(true)}
                          className="inline-flex min-h-9 items-center gap-1.5 bg-qa-blue px-3 py-1.5 text-xs font-semibold text-white">
                          <ClipboardCheck className="h-3.5 w-3.5" /><span>Start Inspection</span>
                        </button>
                      )}
                      {canProd && (
                        <button type="button" onClick={() => setShowAddProduct(true)}
                          className="inline-flex min-h-9 items-center gap-1.5 border border-qa-border bg-white px-3 py-1.5 text-xs font-semibold text-qa-navy hover:bg-slate-50">
                          <Package className="h-3.5 w-3.5" /><span>Add Product</span>
                        </button>
                      )}
                      <button type="button" onClick={() => void loadData()}
                        className="inline-flex min-h-9 items-center gap-1.5 border border-qa-border bg-white px-3 py-1.5 text-xs font-semibold text-qa-navy hover:bg-slate-50">
                        <RefreshCw className="h-3.5 w-3.5" /><span>Refresh</span>
                      </button>
                    </div>
                  </div>
                </section>

                {/* Dashboard Sub-tabs */}
                <div className="quality-tabs" role="tablist" aria-label="Dashboard views">
                  <button type="button" role="tab" aria-selected={dashTab === "tasks"}
                    className={dashTab === "tasks" ? "selected" : ""} onClick={() => setDashTab("tasks")}>
                    My work ({totalPendingTasks})
                  </button>
                  {canOpenWorkspace("/orders", user?.roleId || "") && <button type="button" role="tab" aria-selected={dashTab === "overview"}
                    className={dashTab === "overview" ? "selected" : ""} onClick={() => setDashTab("overview")}>
                    Quality Overview
                  </button>}
                  {canOpenWorkspace("/workspace/reports", user?.roleId || "") && <button type="button" role="tab" aria-selected={dashTab === "analytics"}
                    className={dashTab === "analytics" ? "selected" : ""} onClick={() => setDashTab("analytics")}>
                    Performance &amp; Trends
                  </button>}
                </div>

                {dashTab === "overview" && (
                  <>
                {/* Process Pipeline Chevrons */}
                <ol className="sn-chevrons" aria-label="Production order pipeline">
                  {orderStatusSlices.map((slice) => (
                    <li key={slice.label} className={slice.value > 0 ? "sn-chevron has-orders" : "sn-chevron"}>
                      <span>{slice.label}</span>
                      <strong>{slice.value}</strong>
                    </li>
                  ))}
                </ol>

                    <section className="snapshot-grid">
                      {roleHome.metrics.map(([label, count]) => (
                        <div className="snapshot-item" key={label}><span>{label}</span><strong>{count}</strong></div>
                      ))}
                    </section>

                    {dashReport && (
                      <section className="grid gap-4 lg:grid-cols-2">
                        <div className="border border-qa-border bg-white p-4">
                          <h2 className="mb-3 text-sm font-bold text-qa-navy">Inspections &amp; Outcomes by Stage</h2>
                          <StageBarChart data={stageData} />
                        </div>
                        <div className="border border-qa-border bg-white p-4">
                          <h2 className="mb-3 text-sm font-bold text-qa-navy">Production Order Pipeline</h2>
                          <StatusDonutChart slices={orderStatusSlices} centerLabel="Orders" />
                        </div>
                      </section>
                    )}

                  </>
                )}

                {dashTab === "analytics" && (
                  <div className="space-y-4">
                    <div className="border border-qa-border bg-white p-4">
                      <h2 className="mb-2 text-sm font-bold text-qa-navy">Recent Inspection Volume</h2>
                      <TrendAreaChart points={trendPoints} />
                    </div>
                    <div className="grid gap-4 lg:grid-cols-2">
                      <div className="border border-qa-border bg-white p-4">
                        <h2 className="mb-3 text-sm font-bold text-qa-navy">Top Defect Categories</h2>
                        {!dashReport?.topDefectCategories?.length ? (
                          <p className="text-xs text-qa-muted">No defects logged yet.</p>
                        ) : (
                          <div className="space-y-2">
                            {dashReport.topDefectCategories.slice(0, 6).map((d) => (
                              <div key={d.defect_category} className="flex items-center justify-between border-b border-slate-100 pb-1.5 text-xs">
                                <span className="font-medium capitalize text-qa-text">{d.defect_category.replaceAll("_", " ")}</span>
                                <strong className="erp-num text-qa-navy">{d.count}</strong>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="border border-qa-border bg-white p-4">
                        <h2 className="mb-3 text-sm font-bold text-qa-navy">Recent Inspections</h2>
                        {!recent.length ? (
                          <p className="text-xs text-qa-muted">No inspections recorded yet.</p>
                        ) : (
                          <div className="space-y-2">
                            {recent.slice(0, 6).map((r) => (
                              <Link key={r.id} href={`/qc/inspection/${r.id}`} className="flex items-center justify-between border-b border-slate-100 pb-1.5 text-xs hover:bg-slate-50">
                                <span className="min-w-0 truncate font-semibold text-blue-700">{r.inspection_number} · {r.sku}</span>
                                <span className="shrink-0 uppercase text-qa-muted">{r.status.replaceAll("_", " ")}</span>
                              </Link>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {dashTab === "tasks" && (
                  <>
                    {["COMPANY_ADMIN", "QA_MANAGER"].includes(user?.roleId || "") && <SetupGuide key={user?.tenantId} admin={user?.roleId === "COMPANY_ADMIN"}/>}
                    <TaskHome work={opsTasks} error={opsError} onRetry={() => void loadData()}
                      canApprove={hasPermission(user?.roleId || "", "qc:approve")}/>
                    <section>
                      <div className="section-heading"><div><h2>Quick workflows</h2><p>Jump straight into your role actions.</p></div></div>
                      <div className="quick-grid">
                        {quickWorkflows.map(({ title, text, href, icon: Icon }) => (
                          <Link key={title} href={href} className="quick-card">
                            <span className="quick-icon"><Icon size={19}/></span>
                            <span><strong>{title}</strong><small>{text}</small></span>
                            <ExternalLink size={14} className="quick-arrow"/>
                          </Link>
                        ))}
                      </div>
                    </section>
                  </>
                )}
              </div>
            );
          })()}

          {activeTab === "team" && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm">
                <div>
                  <h1 className="text-2xl font-bold text-qa-navy tracking-tight">Team Management</h1>
                  <p className="text-sm text-qa-muted mt-1">
                    Manage company personnel, assign factory floors, and configure roles.
                  </p>
                </div>
                {(user?.isSuperAdmin || hasPermission(user?.roleId || "", "company:manage_users")) && <div className="flex flex-wrap gap-2"><ExcelImport kind="staff" onSaved={() => void loadData()}/><button
                  onClick={() => setShowInviteModal(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-qa-navy hover:bg-qa-blue text-white text-sm font-medium shadow-sm transition self-start sm:self-auto"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Invite Member</span>
                </button></div>}
              </div>

              <div className="bg-qa-surface border border-qa-border rounded-xl shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table data-mobile-cards className="min-w-full divide-y divide-qa-border text-xs">
                    <thead className="bg-qa-bg">
                      <tr>
                        <th className="px-4 py-3 text-left font-semibold text-qa-muted uppercase tracking-wider">User</th>
                        <th className="px-4 py-3 text-left font-semibold text-qa-muted uppercase tracking-wider">Role</th>
                        <th className="px-4 py-3 text-left font-semibold text-qa-muted uppercase tracking-wider">Assigned Floors</th>
                        <th className="px-4 py-3 text-left font-semibold text-qa-muted uppercase tracking-wider">Status</th>
                        <th className="px-4 py-3 text-left font-semibold text-qa-muted uppercase tracking-wider">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-qa-border">
                      {teamMembers.map((m) => (
                        <tr key={m.id} className="hover:bg-slate-50 transition">
                          <td data-label="User" className="px-4 py-3 font-semibold text-qa-navy">{m.full_name} ({m.email})</td>
                          <td data-label="Role" className="px-4 py-3 font-mono font-bold text-qa-accent">{m.role_id}</td>
                          <td data-label="Assigned Floors" className="px-4 py-3">{m.assigned_floors?.map((f) => f.code).join(", ") || (m.role_id === "PRODUCTION_SUPERVISOR" ? "No floor yet" : "All floors")}</td>
                          <td data-label="Status" className={`px-4 py-3 font-semibold ${m.membership_status==="active"?"text-emerald-700":"text-amber-700"}`}>{m.membership_status.toUpperCase()}</td>
                          <td data-label="Actions" className="px-4 py-3">{(user?.isSuperAdmin || hasPermission(user?.roleId || "", "company:manage_users")) &&
                            <div className="actions"><button type="button" className="btn" onClick={()=>{
                              setEditingUser(m);setEditRoleId(m.role_id);
                              setEditStatus(m.membership_status as "active"|"suspended"|"inactive");
                              setEditFloorIds(m.assigned_floors.map(f=>f.id));setEditUserError("");
                            }}>Edit member</button>{m.membership_status === "active" && <ResetLinkButton id={m.id} name={m.full_name}/>}</div>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {activeTab === "company" && (
            <div className="space-y-6">
              {/* Header */}
              <div className="bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h1 className="text-2xl font-bold text-qa-navy tracking-tight">Company Profile & Legal Entity</h1>
                    <p className="text-sm text-qa-muted mt-1">
                      Organization identity, manufacturing facility details, and evidence photo watermark compliance.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-1 bg-blue-50 border border-blue-200 text-qa-accent text-xs font-mono font-bold rounded-lg">
                      TENANT: {company?.code || "DEFAULT"}
                    </span>
                  </div>
                </div>
              </div>

              {company && <CompanyLogoPanel name={company.name} url={company.logo_url} canEdit={user?.roleId === "COMPANY_ADMIN" || !!user?.isSuperAdmin} onSaved={() => void loadData()}/>}
              {company && company.storage_allocation_mb > 0 && <section className="panel"><h2 className="panel-title">Photo storage</h2><p>{Math.round((company.storage_used_bytes || 0) / 1048576).toLocaleString("en-IN")} MB of {company.storage_allocation_mb.toLocaleString("en-IN")} MB used.</p>{(company.storage_used_bytes || 0) > company.storage_allocation_mb * 1048576 * 0.9 && <p className="alert is-warn">Almost full. New photos are refused when it is full. Ask the platform administrator for more space.</p>}</section>}
              {hasPermission(user?.roleId || "", "company:manage_settings") && <AlertSettings/>}

              {/* Legal Non-Repudiation Watermark Card */}
              <div className="bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm space-y-4">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-5 h-5 text-qa-accent" />
                      <h2 className="text-base font-bold text-qa-navy">Evidence Photo Watermark Overlay</h2>
                    </div>
                    <p className="text-xs text-qa-muted mt-1">
                      Every inspection photograph captured via device camera (Inline QC, Midline QC, Final QC) is burned with this permanent cryptographic watermark overlay for audit non-repudiation.
                    </p>
                  </div>
                </div>

                <div className="p-4 bg-slate-900 rounded-lg border border-slate-700 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-inner">
                  <div>
                    <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 block mb-0.5">
                      Burned Watermark Text
                    </span>
                    <span className="font-mono font-bold text-sm text-white tracking-wide">
                      {company?.watermark_text || "CONFIDENTIAL QA - NO COMMERCIAL VALUE"}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 flex items-center gap-1.5 bg-slate-800/80 px-3 py-1.5 rounded border border-slate-700">
                    <Lock className="w-3.5 h-3.5 text-qa-accent" />
                    <span>Applied server-side to photo buffers</span>
                  </div>
                </div>

                {user?.roleId !== "COMPANY_ADMIN" && !user?.isSuperAdmin && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg flex items-start gap-2.5 text-xs text-amber-900">
                    <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold">Segregation of Duties Notice: </span>
                      As {user?.roleId || "QA Staff"}, you have view-only access to company profile and legal watermarks. Only Company Administrators can modify watermark text or organization credentials to prevent evidence tampering.
                    </div>
                  </div>
                )}
              </div>

              {/* Organization Metadata / Settings Form */}
              <div className="bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm">
                <div className="flex items-center justify-between mb-4 pb-3 border-b border-qa-border">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-5 h-5 text-qa-navy" />
                    <h2 className="text-base font-bold text-qa-navy">Manufacturing Entity Details</h2>
                  </div>
                  <span className="text-xs text-qa-muted">
                    {user?.roleId === "COMPANY_ADMIN" || user?.isSuperAdmin ? "Editable by Company Admin" : "Official Master Record"}
                  </span>
                </div>

                {user?.roleId === "COMPANY_ADMIN" || user?.isSuperAdmin ? (
                  <form onSubmit={handleSaveCompanySettings} className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div>
                      <label className="font-semibold text-qa-navy block mb-1">Company Legal Name</label>
                      <input
                        type="text"
                        required
                        value={companyName}
                        onChange={(e) => setCompanyName(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-qa-border rounded-lg text-sm text-qa-navy"
                      />
                    </div>
                    <div>
                      <label className="font-semibold text-qa-navy block mb-1">Evidence Watermark Text</label>
                      <input
                        type="text"
                        required
                        value={companyWatermark}
                        onChange={(e) => setCompanyWatermark(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-qa-border rounded-lg text-sm font-mono text-qa-navy"
                      />
                    </div>
                    <div>
                      <label className="font-semibold text-qa-navy block mb-1">Official QA Email</label>
                      <input
                        type="email"
                        value={companyEmail}
                        onChange={(e) => setCompanyEmail(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-qa-border rounded-lg text-sm text-qa-navy"
                      />
                    </div>
                    <div>
                      <label className="font-semibold text-qa-navy block mb-1">Contact Phone</label>
                      <input
                        type="text"
                        value={companyPhone}
                        onChange={(e) => setCompanyPhone(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-qa-border rounded-lg text-sm text-qa-navy"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="font-semibold text-qa-navy block mb-1">Plant / Factory Physical Address</label>
                      <input
                        type="text"
                        value={companyAddress}
                        onChange={(e) => setCompanyAddress(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-qa-border rounded-lg text-sm text-qa-navy"
                      />
                    </div>
                    <div className="md:col-span-2 pt-2 flex justify-end">
                      <button
                        type="submit"
                        disabled={savingCompany}
                        className="px-5 py-2 bg-qa-navy hover:bg-slate-800 text-white font-bold rounded-lg shadow-sm flex items-center gap-2 transition"
                      >
                        {savingCompany && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                        <span>{savingCompany ? "Saving Settings..." : "Save Company Profile"}</span>
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <span className="text-qa-muted block text-[11px] mb-0.5">Company Legal Name</span>
                      <span className="font-bold text-sm text-qa-navy">{company?.name || "Not set"}</span>
                    </div>
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <span className="text-qa-muted block text-[11px] mb-0.5">Organization Identifier (Tenant)</span>
                      <span className="font-bold text-sm font-mono text-qa-navy">{company?.code || "Not set"}</span>
                    </div>
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <span className="text-qa-muted block text-[11px] mb-0.5">QA Contact Email</span>
                      <span className="font-medium text-sm text-qa-navy">{company?.email || "Not set"}</span>
                    </div>
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <span className="text-qa-muted block text-[11px] mb-0.5">Plant Telephone</span>
                      <span className="font-medium text-sm text-qa-navy">{company?.phone || "Not set"}</span>
                    </div>
                    <div className="md:col-span-2 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <span className="text-qa-muted block text-[11px] mb-0.5">Manufacturing Facility Address</span>
                      <span className="font-medium text-sm text-qa-navy">
                        {company?.address || "Not set"}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "floors" && <FloorManager floors={allFloors}
            canManage={hasPermission(user?.roleId || "", "company:manage_floors")} refresh={loadData}/>}
        </main>

      {selectedProductForCad && (
        <div className="drawer-backdrop" onClick={() => setSelectedProductForCad(null)}>
          <div className="drawer" role="dialog" aria-modal="true" aria-labelledby="cad-title" onClick={(e) => e.stopPropagation()}>
            <header><div><p>{selectedProductForCad.sku}</p><h2 id="cad-title">{selectedProductForCad.name}</h2></div>
              <button type="button" className="icon-btn" aria-label="Close drawings" onClick={() => setSelectedProductForCad(null)}><X size={18}/></button></header>
            <div className="drawer-body"><ProductDrawings product={selectedProductForCad} canManage={hasPermission(user?.roleId || "", "cad:manage")} onChanged={() => void loadData()}/></div>
          </div>
        </div>
      )}

      {/* MODAL: ADD PRODUCT */}
      {editingUser && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/50 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="edit-member-title" className="max-h-[90dvh] w-full max-w-lg overflow-y-auto border bg-white p-5">
            <h2 id="edit-member-title" className="text-lg font-bold">Edit {editingUser.full_name}</h2>
            <form key={editingUser.id} onSubmit={handleSaveMember} className="mt-4 space-y-3 text-sm">
              <label className="field">Name<input name="fullName" required minLength={2} maxLength={100} defaultValue={editingUser.full_name}/></label>
              <label className="field">Phone, with country code<input name="phone" maxLength={50} defaultValue={editingUser.phone || ""} placeholder="+91 98765 43210"/></label>
              <label className="block font-semibold">Role
                <select value={editRoleId} onChange={e=>setEditRoleId(e.target.value)} className="mt-1 block w-full border p-2">
                  {availableRoles.filter(r=>r.isAssignable && (r.id!=="PLATFORM_SUPER_ADMIN"||user?.isSuperAdmin))
                    .map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
                </select></label>
              <label className="block font-semibold">Status
                <select value={editStatus} onChange={e=>setEditStatus(e.target.value as typeof editStatus)} className="mt-1 block w-full border p-2">
                  <option value="active">Active</option><option value="suspended">Suspended</option><option value="inactive">Inactive</option>
                </select></label>
              <fieldset><legend className="font-semibold">Assigned floors</legend>
                {floors.map(f=><label key={f.id} className="flex items-center gap-2 py-1">
                  <input type="checkbox" checked={editFloorIds.includes(f.id)} onChange={e=>setEditFloorIds(prev=>
                    e.target.checked?[...prev,f.id]:prev.filter(id=>id!==f.id))}/>{f.name}</label>)}
              </fieldset>
              {editUserError&&<p role="alert" className="text-red-700">{editUserError}</p>}
              <div className="flex justify-end gap-2"><button type="button" onClick={()=>setEditingUser(null)} className="border px-3 py-2">Cancel</button>
                <button disabled={savingUser} className="bg-qa-navy px-3 py-2 text-white">{savingUser?"Saving…":"Save member"}</button></div>
            </form>
          </div>
        </div>
      )}
      {showInviteModal && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/50 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="invite-member-title"
            className="max-h-[90dvh] w-full max-w-lg overflow-y-auto border border-qa-border bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 id="invite-member-title" className="text-lg font-bold text-qa-navy">Invite member</h2>
              <button type="button" aria-label="Close" onClick={() => setShowInviteModal(false)}><X size={20}/></button>
            </div>
            <form onSubmit={handleInviteMember} className="space-y-3 text-sm">
              <label className="block font-semibold">Full name
                <input autoFocus required minLength={2} maxLength={100} value={inviteFullName} onChange={e=>setInviteFullName(e.target.value)}
                  className="mt-1 block w-full border border-qa-border bg-white px-3 py-2"/></label>
              <label className="block font-semibold">Email address
                <input required type="email" value={inviteEmail} onChange={e=>setInviteEmail(e.target.value)}
                  className="mt-1 block w-full border border-qa-border bg-white px-3 py-2"/></label>
              <label className="block font-semibold">Phone number (optional)
                <input type="tel" value={invitePhone} onChange={e=>setInvitePhone(e.target.value)} placeholder="Country code and number"
                  className="mt-1 block w-full border border-qa-border bg-white px-3 py-2"/></label>
              <label className="block font-semibold">Role
                <select value={inviteRoleId} onChange={e=>setInviteRoleId(e.target.value)}
                  className="mt-1 block w-full border border-qa-border bg-white px-3 py-2">
                  {availableRoles.filter(r=>r.isAssignable && (r.id!=="PLATFORM_SUPER_ADMIN" || user?.isSuperAdmin))
                    .map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
                </select></label>
              <label className="block font-semibold">Initial password
                <input required type="password" autoComplete="new-password" minLength={8} value={invitePassword}
                  onChange={e=>setInvitePassword(e.target.value)} className="mt-1 block w-full border border-qa-border bg-white px-3 py-2"/>
                <span className="text-xs font-normal text-qa-muted">At least 8 characters. Share securely with the member.</span>
              </label>
              <fieldset><legend className="font-semibold">Assigned floors</legend>
                <div className="mt-2 grid gap-2">{floors.map(f=><label key={f.id} className="flex items-center gap-2">
                  <input type="checkbox" checked={inviteFloorIds.includes(f.id)} onChange={e=>setInviteFloorIds(prev=>
                    e.target.checked?[...prev,f.id]:prev.filter(id=>id!==f.id))}/>{f.name} ({f.code})</label>)}</div>
              </fieldset>
              {inviteError && <p role="alert" className="text-red-700">{inviteError}</p>}
              <div className="flex justify-end gap-2 border-t border-qa-border pt-3">
                <button type="button" onClick={()=>setShowInviteModal(false)} className="border px-4 py-2">Cancel</button>
                <button disabled={invitingUser} className="bg-qa-navy px-4 py-2 font-semibold text-white disabled:opacity-50">
                  {invitingUser?"Adding…":"Add member"}</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {showAddCategory && (
        <div className="fixed inset-0 z-[80] bg-slate-900/50 flex items-center justify-center p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="category-dialog-title"
            className="w-full max-w-md rounded-xl bg-qa-surface border border-qa-border p-5 shadow-xl">
            <h2 id="category-dialog-title" className="text-lg font-bold text-qa-navy">Create product category</h2>
            <form onSubmit={handleCreateCategory} className="mt-4 space-y-4 text-sm">
              <label className="block font-semibold">Category name
                <input required minLength={2} maxLength={100} value={categoryName} onChange={e => setCategoryName(e.target.value)}
                  placeholder="e.g. Dining Tables" className="mt-1 w-full rounded-lg border border-qa-border bg-qa-bg px-3 py-2" />
              </label>
              <label className="block font-semibold">Category code
                <input required minLength={2} maxLength={50} value={categoryCode} onChange={e => setCategoryCode(e.target.value.toUpperCase())}
                  placeholder="e.g. DINING" className="mt-1 w-full rounded-lg border border-qa-border bg-qa-bg px-3 py-2" />
              </label>
              {categoryError && <p role="alert" className="text-red-700">{categoryError}</p>}
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowAddCategory(false)} className="px-3 py-2 rounded-lg border">Cancel</button>
                <button disabled={savingCategory} className="px-4 py-2 rounded-lg bg-qa-navy text-white">{savingCategory ? "Saving…" : "Save category"}</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {showAddProduct && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-qa-surface rounded-xl border border-qa-border shadow-xl max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-qa-border pb-3">
              <h3 className="font-bold text-sm text-qa-navy flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-qa-accent" />
                <span>Register New Master Product</span>
              </h3>
              <button onClick={() => setShowAddProduct(false)} className="text-qa-muted hover:text-qa-navy">
                <X className="w-4 h-4" />
              </button>
            </div>

            {productError && (
              <div className="p-2.5 rounded bg-red-50 text-qa-danger text-xs border border-red-200">
                {productError}
              </div>
            )}

            <form onSubmit={handleCreateProduct} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-qa-text block mb-1">Product SKU</label>
                  <input
                    type="text"
                    required
                    value={newProdSku}
                    onChange={(e) => setNewProdSku(e.target.value)}
                    placeholder="e.g. NC-DT-88"
                    className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg font-mono uppercase"
                  />
                </div>
                <SearchSelect label="Product category" required value={newProdCatId} onChange={setNewProdCatId} options={categories.map(c=>({value:c.id,label:c.name+" ("+c.code+")"}))}/>
              </div>
              <button type="button" onClick={() => { setCategoryError(""); setShowAddCategory(true); }}
                className="text-qa-accent font-semibold underline">+ Create a new category</button>

              <div>
                <label className="font-semibold text-qa-text block mb-1">Product Name</label>
                <input
                  type="text"
                  required
                  value={newProdName}
                  onChange={(e) => setNewProdName(e.target.value)}
                  placeholder="e.g. Nordic Oak 8-Seater Dining Table"
                  className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-qa-text block mb-1">Material</label>
                  <input
                    type="text"
                    value={newProdMaterial}
                    onChange={(e) => setNewProdMaterial(e.target.value)}
                    className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg"
                  />
                </div>
                <div>
                  <label className="font-semibold text-qa-text block mb-1">Finish</label>
                  <input
                    type="text"
                    value={newProdFinish}
                    onChange={(e) => setNewProdFinish(e.target.value)}
                    className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2">
                <div>
                  <label className="font-semibold text-qa-text block mb-1">Length (mm)</label>
                  <input
                    type="number"
                    value={newProdLength}
                    min={1} onChange={(e) => setNewProdLength(e.target.value)}
                    className="w-full px-2.5 py-2 bg-qa-bg border border-qa-border rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold text-qa-text block mb-1">Width (mm)</label>
                  <input
                    type="number"
                    value={newProdWidth}
                    min={1} onChange={(e) => setNewProdWidth(e.target.value)}
                    className="w-full px-2.5 py-2 bg-qa-bg border border-qa-border rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold text-qa-text block mb-1">Height (mm)</label>
                  <input
                    type="number"
                    value={newProdHeight}
                    min={1} onChange={(e) => setNewProdHeight(e.target.value)}
                    className="w-full px-2.5 py-2 bg-qa-bg border border-qa-border rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold text-qa-text block mb-1">Tolerance</label>
                  <input
                    type="number"
                    step="0.1"
                    value={newProdTolerance}
                    min="0.01" onChange={(e) => setNewProdTolerance(e.target.value)}
                    className="w-full px-2.5 py-2 bg-qa-bg border border-qa-border rounded-lg font-mono font-bold text-qa-accent"
                  />
                </div>
              </div>

              <label className="block font-semibold">Product description (optional)
                <textarea value={newProdDesc} onChange={e=>setNewProdDesc(e.target.value)} rows={3}
                  className="mt-1 block w-full border border-qa-border bg-white px-3 py-2"/>
              </label>
              <label className="field">Construction details (optional)<textarea value={newProdSpecs} rows={3} maxLength={5000} placeholder="Joints, panels, hardware and how it is built" onChange={(e) => setNewProdSpecs(e.target.value)}/></label>
              <div className="pt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddProduct(false)}
                  className="px-3 py-2 rounded-lg text-qa-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingProduct}
                  className="px-4 py-2 rounded-lg bg-qa-navy text-white font-bold flex items-center gap-1.5"
                >
                  {addingProduct && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>{addingProduct ? "Registering..." : "Register Product"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ADD ORDER */}
      {showAddOrder && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div role="dialog" aria-modal="true" aria-label="Schedule production order" className="max-h-[90dvh] overflow-y-auto bg-qa-surface border border-qa-border shadow-xl max-w-xl w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-qa-border pb-3">
              <h3 className="font-bold text-sm text-qa-navy flex items-center gap-2">
                <Package className="w-4 h-4 text-qa-accent" />
                <span>Schedule New Production Order</span>
              </h3>
              <button onClick={() => setShowAddOrder(false)} className="text-qa-muted hover:text-qa-navy">
                <X className="w-4 h-4" />
              </button>
            </div>

            {orderError && (
              <div className="p-2.5 rounded bg-red-50 text-qa-danger text-xs border border-red-200">
                {orderError}
              </div>
            )}

            <form onSubmit={handleCreateOrder} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-qa-text block mb-1">Order Number</label>
                  <input
                    type="text"
                    required
                    value={orderNum}
                    onChange={(e) => setOrderNum(e.target.value)}
                    placeholder="e.g. PO-2026-901"
                    className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg font-mono uppercase"
                  />
                </div>
                <SearchSelect label="Customer" required value={orderCustId} onChange={setOrderCustId} options={customers.filter(c=>c.status!=="inactive").map(c=>({value:c.id,label:c.name+" ("+c.code+")"}))}/>
              </div>
              {hasPermission(user?.roleId || "", "customers:manage") && <button type="button" className="font-semibold text-blue-700 underline"
                onClick={()=>{setCustomerError("");setShowAddCustomer(true);}}>+ Create customer</button>}

              <div className="form-grid"><label className="field">Sales order number (optional)<input value={orderSales} maxLength={100} onChange={(e) => setOrderSales(e.target.value)}/></label>
                <label className="field">Production starts (optional)<input type="date" max={orderTargetDate || undefined} value={orderStart} onChange={(e) => setOrderStart(e.target.value)}/></label></div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-qa-text block mb-1">Target Dispatch Date</label>
                  <input
                    type="date"
                    required
                    value={orderTargetDate}
                    onChange={(e) => setOrderTargetDate(e.target.value)}
                    className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold text-qa-text block mb-1">Priority</label>
                  <select
                    value={orderPriority}
                    onChange={(e) => setOrderPriority(e.target.value as "standard" | "rush" | "urgent")}
                    className="w-full px-3 py-2 bg-qa-bg border border-qa-border rounded-lg font-semibold"
                  >
                    <option value="standard">Standard Priority</option>
                    <option value="rush">Rush Order</option>
                    <option value="urgent">Urgent / Critical</option>
                  </select>
                </div>
              </div>

              <fieldset className="border border-qa-border p-3">
                <legend className="px-1 font-semibold">Stage dates and assigned employees</legend>
                <p className="mb-2 text-qa-muted">Set dates in production order. Each employee sees their assigned work.</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {([ ["assembly_fit","Assembly"],["polishing","Polishing"],["packing","Packing"],["dispatch","Dispatch"] ] as const)
                    .filter(([stage])=>stage!=="polishing"||orderItemsInput.some(item=>needsPolishing(item.routing)))
                    .map(([stage,label])=>(
                    <div key={stage} className="grid grid-cols-2 gap-2 border p-2">
                      <label className="font-semibold">{label} date
                        <input type="date" required value={stage==="dispatch"?orderTargetDate:stageDates[stage]}
                          onChange={e=>stage==="dispatch"?setOrderTargetDate(e.target.value):setStageDates(v=>({...v,[stage]:e.target.value}))}
                          className="mt-1 w-full border border-qa-border bg-white p-2"/>
                      </label>
                      <label className="font-semibold">Employee
                        <select required value={stageAssignees[stage]} onChange={e=>setStageAssignees(v=>({...v,[stage]:e.target.value}))}
                          className="mt-1 w-full border border-qa-border bg-white p-2">
                          <option value="">Select employee</option>
                          {orderAssignees.filter(a=>stageTaskRoles[stage].includes(a.role_id)).map(a=><option key={a.id} value={a.id}>{a.full_name}</option>)}
                        </select>
                      </label>
                    </div>
                  ))}
                </div>
              </fieldset>

              {/* Order Items Section */}
              <div>
                <label className="font-semibold text-qa-text block mb-1">Order Line Items</label>
                <div className="space-y-3 p-3 bg-qa-bg rounded-lg border border-qa-border">
                  {orderItemsInput.map((item, idx) => (
                    <div key={idx} className="space-y-3 border-b border-qa-border pb-3">
                    <div className="flex items-center gap-2 w-full min-w-0">
                      <div className="min-w-0 flex-1"><SearchSelect label={`Product line ${idx+1}`} required value={item.productId}
                        onChange={value=>setOrderItemsInput(current=>current.map((line,i)=>i===idx?{...line,productId:value}:line))}
                        load={findProducts}/></div>
                      <input
                        type="number"
                        min="1"
                        required
                        aria-label={`Quantity for product line ${idx+1}`}
                        value={item.quantity}
                        onChange={(e) => {
                          const updated = [...orderItemsInput];
                          const before = Number(updated[idx].quantity), now = Number(e.target.value);
                          // Suggest lots as the quantity becomes large, and drop the suggestion when it is small again.
                          updated[idx] = { ...updated[idx], quantity: now, ...(now > LOTS_FROM && before <= LOTS_FROM ? { lotSize: SUGGESTED_LOT } : now <= LOTS_FROM ? { lotSize: 0 } : {}) };
                          setOrderItemsInput(updated);
                        }}
                        placeholder="Qty"
                        className="w-20 shrink-0 px-2 py-1.5 bg-white border border-qa-border rounded font-mono text-xs text-center"
                      />
                      <button
                        type="button"
                        disabled={orderItemsInput.length <= 1}
                        onClick={() => setOrderItemsInput(orderItemsInput.filter((_, i) => i !== idx))}
                        className="shrink-0 p-1.5 text-qa-danger hover:bg-red-50 rounded transition disabled:opacity-30 disabled:cursor-not-allowed"
                        title={orderItemsInput.length <= 1 ? "At least one item required" : "Remove line item"}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {(Number(item.quantity) > LOTS_FROM || !!item.lotSize) && <div className="lot-split"><label className="check-row"><input type="checkbox" checked={!!item.lotSize} onChange={e=>setOrderItemsInput(current=>current.map((line,i)=>i===idx?{...line,lotSize:e.target.checked?SUGGESTED_LOT:0}:line))}/><span>Make and check this in lots</span></label>
                      {!!item.lotSize && <label className="field">Pieces in each lot<input type="number" min={1} max={LOTS_FROM} required value={item.lotSize} onChange={e=>setOrderItemsInput(current=>current.map((line,i)=>i===idx?{...line,lotSize:Math.max(1,Number(e.target.value)||1)}:line))}/></label>}
                      <p className="hint">{item.lotSize ? `${Math.ceil(item.quantity/item.lotSize).toLocaleString("en-IN")} lots. Each lot gets its own inline, midline and final check, so one bad lot does not hold up the rest.` : "Without lots, one inline check would cover the whole quantity."}</p></div>}
                    <RoutingFields value={item.routing} onChange={routing=>setOrderItemsInput(current=>
                      current.map((line,i)=>i===idx?{...line,routing}:line))}/>
                    </div>
                  ))}
                  {!productTotal&&<p role="status" className="text-sm text-slate-600">Register a product before scheduling an order.</p>}
                  <button
                    type="button"
                    onClick={() => {
                      setOrderItemsInput(current=>[...current,{productId:"",quantity:1,batch:"",routing:emptyRouting()}]);
                    }}
                    disabled={!productTotal}
                    className="text-xs font-semibold text-qa-accent hover:underline flex items-center gap-1 mt-1"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Product Line</span>
                  </button>
                </div>
              </div>
              {orderItemsInput.map((item,idx)=><label key={idx} className="block font-semibold">
                Batch number · line {idx+1} (optional)
                <input value={item.batch} maxLength={100} onChange={e=>setOrderItemsInput(current=>current.map((line,i)=>i===idx?{...line,batch:e.target.value}:line))}
                  className="mt-1 block w-full border border-qa-border bg-white px-3 py-2"/>
              </label>)}
              <label className="block font-semibold">Order notes (optional)
                <textarea value={orderNotes} onChange={e=>setOrderNotes(e.target.value)} rows={3}
                  className="mt-1 block w-full border border-qa-border bg-white px-3 py-2"/>
              </label>

              <div className="pt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddOrder(false)}
                  className="px-3 py-2 rounded-lg text-qa-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingOrder}
                  className="px-4 py-2 rounded-lg bg-qa-navy text-white font-bold flex items-center gap-1.5"
                >
                  {addingOrder && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>{addingOrder ? "Scheduling..." : "Schedule Order"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {editingStageTask && <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/50 p-4">
        <form onSubmit={saveStageTask} role="dialog" aria-modal="true" aria-label="Edit stage schedule"
          className="w-full max-w-md space-y-3 border bg-white p-4 shadow-xl">
          <h2 className="text-lg font-bold">Edit {editingStageTask.stage.replaceAll("_"," ")} task</h2>
          {orderError&&<p role="alert" className="text-red-700">{orderError}</p>}
          <label className="block">Planned date
            <input type="date" required value={editingStageTask.plannedDate}
              onChange={e=>setEditingStageTask(v=>v&&({...v,plannedDate:e.target.value}))}
              className="mt-1 w-full border p-2"/></label>
          <label className="block">Assigned employee
            <select required value={editingStageTask.assignedTo}
              onChange={e=>setEditingStageTask(v=>v&&({...v,assignedTo:e.target.value}))}
              className="mt-1 w-full border p-2">
              {orderAssignees.filter(a=>stageTaskRoles[editingStageTask.stage]?.includes(a.role_id)).map(a=><option key={a.id} value={a.id}>{a.full_name}</option>)}
            </select></label>
          {editingStageTask.hasLots && <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={!!editingStageTask.allLots}
            onChange={e=>setEditingStageTask(v=>v&&({...v,allLots:e.target.checked}))}/>Change every lot of this product{editingStageTask.lot?`, not only ${editingStageTask.lot}`:""}</label>}
          <label className="block">Reason for revised date
            <textarea value={stageEditReason} onChange={e=>setStageEditReason(e.target.value)}
              maxLength={1000} className="mt-1 w-full border p-2"/></label>
          <div className="flex gap-2"><button type="button" onClick={()=>setEditingStageTask(null)} className="border px-3 py-2">Cancel</button>
            <button className="bg-blue-800 px-3 py-2 text-white">Save schedule</button></div>
        </form>
      </div>}
      {showAddCustomer && showAddOrder && <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/50 p-4">
        <div role="dialog" aria-modal="true" aria-labelledby="customer-title"
          className="max-h-[90dvh] w-full max-w-md overflow-y-auto border bg-white p-5 shadow-xl">
          <h2 id="customer-title" className="text-lg font-bold text-qa-navy">Create customer</h2>
          <form onSubmit={handleCreateCustomer} className="mt-4 space-y-3 text-sm">
            {[
              ["name","Customer name",2,255,true,"text"],
              ["code","Customer code",2,50,true,"text"],
              ["contactEmail","Contact email",0,255,false,"email"],
              ["phone","Phone",0,50,false,"tel"]
            ].map(([name,label,min,max,required,type])=><label key={String(name)} className="block font-semibold">
              {label}{!required&&" (optional)"}
              <input name={String(name)} type={String(type)} required={Boolean(required)} minLength={Number(min)||undefined} maxLength={Number(max)}
                autoFocus={name==="name"} className="mt-1 block w-full border border-qa-border bg-white px-3 py-2"/>
            </label>)}
            <label className="block font-semibold">Address (optional)
              <textarea name="address" rows={3} className="mt-1 block w-full border border-qa-border bg-white px-3 py-2"/>
            </label>
            {customerError&&<p role="alert" className="text-red-700">{customerError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" disabled={savingCustomer} onClick={()=>setShowAddCustomer(false)} className="border px-4 py-2">Cancel</button>
              <button disabled={savingCustomer} className="bg-qa-navy px-4 py-2 font-semibold text-white">{savingCustomer?"Saving…":"Save customer"}</button>
            </div>
          </form>
        </div>
      </div>}
      {orderOpen && !loading && <OrderEditor key={orderOpen} canEnd={!!user?.isSuperAdmin || hasPermission(user?.roleId || "", "orders:end")} id={orderOpen} customers={customers.filter((c) => c.status !== "inactive")} canManage={!!user?.isSuperAdmin || hasPermission(user?.roleId || "", "orders:manage")} onClose={() => setOrderOpen(null)} onSaved={(text) => { showToast("success", text); void loadOrders(); }}/>}
      {categoryOpen && <RecordForm title={`Edit ${categoryOpen.code}`} onClose={() => setCategoryOpen(null)} fields={[{ name: "name", label: "Name", required: true, minLength: 2, maxLength: 100, value: categoryOpen.name, wide: true }, { name: "description", label: "Description", type: "textarea", maxLength: 500, value: categoryOpen.description }]}
        save={async (v) => { await sendJson(`/api/categories/${categoryOpen.id}`, "PATCH", { name: v.name, description: v.description || undefined }); showToast("success", "Category saved."); await loadData(); }}/>}
      {showImport && <ProductImportDialog onClose={() => setShowImport(false)} onImported={async (text) => { showToast("success", text); await loadProducts(); }}/>}
      {productOpen && <ProductEditor product={productOpen} categories={categories} onClose={() => setProductOpen(null)} onSaved={() => { showToast("success", "Product saved."); void loadProducts(); }}/>}
      {showQuickInspection && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-900/50 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="quick-insp-title"
            className="max-h-[90dvh] w-full max-w-lg overflow-y-auto border border-qa-border bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-qa-border pb-3">
              <h2 id="quick-insp-title" className="text-base font-bold text-qa-navy">Start QC Inspection</h2>
              <button type="button" onClick={() => setShowQuickInspection(false)} className="p-1 text-qa-muted hover:text-qa-navy">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleQuickCreateInspection} className="mt-4 space-y-3 text-xs">
              {quickInspError && <p role="alert" className="border border-red-200 bg-red-50 p-2.5 text-red-700">{quickInspError}</p>}
              <SearchSelect
                label="Order & Product Line"
                required
                value={quickOrderItemKey}
                onChange={setQuickOrderItemKey}
                placeholder="Search order number or SKU..."
                load={async (query) => (await findLines(query)).map((l) => ({ value: `${l.order_id}::${l.id}`, label: lineLabel(l) }))}
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block font-semibold text-qa-navy">
                  Inspection Stage
                  <select value={quickStage} onChange={(e) => setQuickStage(e.target.value as typeof quickStage)}
                    className="mt-1 block w-full border border-qa-border bg-white px-3 py-2 text-xs">
                    <option value="inline">Inline QC (First-5)</option>
                    <option value="midline">Midline QC</option>
                    <option value="final">Final QC</option>
                    <option value="raw_material">Raw Material QC</option>
                    <option value="component">Component QC</option>
                    <option value="white_goods">White Goods QC</option>
                  </select>
                </label>
                <label className="block font-semibold text-qa-navy">
                  Factory floor
                  <select value={quickFloorId} onChange={(e) => setQuickFloorId(e.target.value)}
                    className="mt-1 block w-full border border-qa-border bg-white px-3 py-2 text-xs">
                    <option value="">Use the usual floor</option>
                    {floors.map((f) => <option key={f.id} value={f.id}>{f.name} ({f.code})</option>)}
                  </select>
                </label>
              </div>
              {quickStage !== "inline" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block font-semibold text-qa-navy">
                    Sample Quantity
                    <input type="number" min="1" max="10000" required value={quickQty} onChange={(e) => setQuickQty(e.target.value)}
                      className="mt-1 block w-full border border-qa-border bg-white px-3 py-2 text-xs" />
                  </label>
                  <label className="block font-semibold text-qa-navy">
                    Sampling Reason
                    <input type="text" required={quickStage === "midline"} value={quickReason} onChange={(e) => setQuickReason(e.target.value)}
                      placeholder="e.g. 50% batch check" className="mt-1 block w-full border border-qa-border bg-white px-3 py-2 text-xs" />
                  </label>
                </div>
              )}
              <InspectorPicker show={hasPermission(user?.roleId || "", "qc:create")} value={quickInspector} onChange={setQuickInspector}/>
              <div className="flex justify-end gap-2 border-t border-qa-border pt-3">
                <button type="button" onClick={() => setShowQuickInspection(false)} className="border border-qa-border px-4 py-2 font-semibold text-qa-navy">Cancel</button>
                <button type="submit" disabled={creatingQuickInsp} className="bg-qa-navy px-4 py-2 font-semibold text-white disabled:opacity-50">
                  {creatingQuickInsp ? "Saving…" : quickInspector ? "Assign" : "Create & Open Inspection"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      </WorkspaceFrame>
    </div>
  );
}
