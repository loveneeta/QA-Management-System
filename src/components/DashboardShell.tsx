"use client";
import { ProductDimensionPreview } from "./ProductDimensionPreview";
import { DxfReview } from "./DxfReview";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { WorkspaceFrame } from "./WorkspaceFrame";
import { RoutingFields, emptyRouting, type RoutingFieldsValue } from "./RoutingFields";
import { canOpenWorkspace } from "@/lib/auth/workspace-access";
import { hasPermission } from "@/lib/auth/roles";
import { SearchSelect } from "./SearchSelect";
import { FloorManager } from "./FloorManager";
import Link from "next/link";
import { InlineQCModule } from "./InlineQCModule";
import { MidlineQCModule } from "./MidlineQCModule";
import ReworkModule from "./ReworkModule";
import { FinalQCModule } from "./FinalQCModule";
import { ReportingModule } from "./ReportingModule";
import { LaunchCenterModule } from "./LaunchCenterModule";
import { Rocket } from "lucide-react";
import { BarChart3 } from "lucide-react";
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

interface DrawingItem {
  id: string;
  drawing_number: string;
  title: string;
  version: string;
  file_url: string;
  file_name: string;
  file_size_bytes: number;
  mime_type: string;
  sha256_checksum: string;
  is_current: boolean;
  metadata?: Record<string, unknown>;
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

export function DashboardShell({
  initialTab = "overview",
}: {
  initialTab?: "overview" | "team" | "company" | "floors" | "products" | "orders" | "inline_qc" | "midline_qc" | "rework" | "final_qc" | "reports" | "launch";
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<"overview" | "team" | "company" | "floors" | "products" | "orders" | "inline_qc" | "midline_qc" | "rework" | "final_qc" | "reports" | "launch">(initialTab);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [tenants, setTenants] = useState<TenantItem[]>([]);
  const [floors, setFloors] = useState<FloorItem[]>([]);
  const [company, setCompany] = useState<CompanyDetails | null>(null);
  const [teamMembers, setTeamMembers] = useState<UserMember[]>([]);
  const [availableRoles, setAvailableRoles] = useState<RoleDefinitionItem[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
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
  const [productDrawingsList, setProductDrawingsList] = useState<DrawingItem[]>([]);
  const [loadingDrawings, setLoadingDrawings] = useState(false);
  const [showUploadDrawing, setShowUploadDrawing] = useState(false);
  const [dwgNumber, setDwgNumber] = useState("");
  const [dwgTitle, setDwgTitle] = useState("");
  const [dwgVersion, setDwgVersion] = useState("v1.0");
  const [selectedCadFile, setSelectedCadFile] = useState<File | null>(null);
  const [cadFileBase64, setCadFileBase64] = useState<string>("");
  const [uploadingDrawing, setUploadingDrawing] = useState(false);

  // Add Order Modal
  const [showAddOrder, setShowAddOrder] = useState(false);
  const [orderCustId, setOrderCustId] = useState("");
  const [orderNum, setOrderNum] = useState("");
  const [orderTargetDate, setOrderTargetDate] = useState("");
  const [orderPriority, setOrderPriority] = useState<"standard" | "rush" | "urgent">("standard");
  const [orderNotes, setOrderNotes] = useState("");
  const [orderItemsInput, setOrderItemsInput] = useState<{ productId: string; quantity: number; batch: string; routing: RoutingFieldsValue }[]>([]);
  const [addingOrder, setAddingOrder] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);

  const showToast = (type: "success" | "error", text: string) => {
    setToastMessage({ type, text });
    setTimeout(() => setToastMessage(null), 4000);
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
      setTenants(data.availableTenants || []);

      const [compRes, floorRes, usersRes, rolesRes, prodRes, catRes, custRes, ordRes] = await Promise.all([
        fetch("/api/company"),
        fetch("/api/floors"),
        fetch("/api/users"),
        fetch("/api/roles"),
        fetch("/api/products"),
        fetch("/api/categories"),
        fetch("/api/customers"),
        fetch("/api/orders"),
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

      if (prodRes.ok) {
        const prodData = await prodRes.json();
        setProducts(prodData.products || []);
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

      if (ordRes.ok) {
        const ordData = await ordRes.json();
        setOrders(ordData.orders || []);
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

  // Recheck orders on entry so lines created elsewhere are immediately available in Inline QC.
  useEffect(() => {
    if (activeTab !== "inline_qc") return;
    let cancelled = false;
    void fetch("/api/orders").then(async (res) => {
      if (!res.ok) return;
      const data = await res.json();
      if (!cancelled) setOrders(data.orders || []);
    }).catch(() => {
      if (!cancelled) showToast("error", "Could not refresh production orders for Inline QC.");
    });
    return () => { cancelled = true; };
  }, [activeTab]);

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

  // Open CAD drawer for product
  const openCadDrawer = async (product: ProductItem) => {
    setSelectedProductForCad(product);
    setShowUploadDrawing(false);
    setSelectedCadFile(null);
    setCadFileBase64("");
    setLoadingDrawings(true);
    try {
      const res = await fetch(`/api/products/${product.id}/drawings`);
      if (res.ok) {
        const data = await res.json();
        setProductDrawingsList(data.drawings || []);
      }
    } finally {
      setLoadingDrawings(false);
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
    setSavingUser(true); setEditUserError("");
    try {
      const res = await fetch(`/api/users/${editingUser.id}`, { method:"PATCH", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({roleId:editRoleId,status:editStatus,floorIds:editFloorIds}) });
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
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setProductError(data.error || "Failed to create product");
        return;
      }

      setNewProdSku("");
      setNewProdName("");
      setNewProdDesc("");
      setNewProdMaterial("");setNewProdFinish("");setNewProdLength("");setNewProdWidth("");setNewProdHeight("");setNewProdTolerance("");
      setShowAddProduct(false);
      showToast("success", `Product '${data.product.sku}' registered in master catalog.`);

      const prodRes = await fetch("/api/products");
      if (prodRes.ok) {
        const prodData = await prodRes.json();
        setProducts(prodData.products || []);
      }
    } catch {
      setProductError("Error communicating with server.");
    } finally {
      setAddingProduct(false);
    }
  };

  // Upload/Register CAD Drawing
  const handleUploadDrawing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProductForCad) return;
    setUploadingDrawing(true);

    try {
      if (!selectedCadFile || !cadFileBase64) {
        showToast("error", "Select a CAD file and wait for it to finish loading.");
        return;
      }
      const filePayloadBase64 = cadFileBase64;
      const finalFileName = selectedCadFile.name;
      const finalMimeType = /\.dxf$/i.test(finalFileName) ? "application/dxf" : (selectedCadFile.type || "application/octet-stream");

      const res = await fetch(`/api/products/${selectedProductForCad.id}/drawings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          drawingNumber: dwgNumber,
          title: dwgTitle,
          version: dwgVersion,
          fileName: finalFileName,
          mimeType: finalMimeType,
          fileBase64: filePayloadBase64,
          metadata: {
            approvedBy: user?.fullName || "QA Team",
            sheetCount: 1,
            originalSize: selectedCadFile ? selectedCadFile.size : 1024,
            originalName: selectedCadFile ? selectedCadFile.name : finalFileName,
            uploadedAt: new Date().toISOString(),
          },
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        showToast("error", data.error || "Failed to upload CAD drawing");
        return;
      }

      setShowUploadDrawing(false);
      setDwgNumber("");
      setDwgTitle("");
      setSelectedCadFile(null);
      setCadFileBase64("");
      showToast("success", `CAD Drawing ${dwgVersion} uploaded and SHA-256 hashed.`);

      // Refresh drawings
      await openCadDrawer(selectedProductForCad);
      const prodRes = await fetch("/api/products");
      if (prodRes.ok) {
        const prodData = await prodRes.json();
        setProducts(prodData.products || []);
      }
    } catch {
      showToast("error", "Error uploading CAD drawing.");
    } finally {
      setUploadingDrawing(false);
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
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: orderCustId || undefined,
          orderNumber: orderNum,
          targetDispatchDate: orderTargetDate,
          priority: orderPriority,
          notes: orderNotes || undefined,
          items: orderItemsInput.map((item) => ({
            productId: item.productId,
            orderedQuantity: Number(item.quantity),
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

      setOrderNum("");
      setOrderNotes("");
      setOrderItemsInput([]);
      setShowAddOrder(false);
      showToast("success", `Production Order '${data.order.order_number}' scheduled.`);

      const ordRes = await fetch("/api/orders");
      if (ordRes.ok) {
        const ordData = await ordRes.json();
        setOrders(ordData.orders || []);
      }
    } catch {
      setOrderError("Error communicating with server.");
    } finally {
      setAddingOrder(false);
    }
  };

  const roleHome = (() => {
    const role = user?.roleId;
    if (user?.isSuperAdmin || role === "PLATFORM_SUPER_ADMIN") return {
      title: "Platform administration",
      summary: "Manage tenant access and monitor platform operations.",
      actions: [
        { title: "Tenant administration", text: "Review company workspaces and access", href: "/team", icon: Building2 },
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
      metrics: [["Products", products.length], ["Orders", orders.length], ["Factory floors", floors.length], ["Team members", teamMembers.length]],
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
      metrics: [["Orders in view", orders.length], ["Products in scope", products.length], ["Quality role", "Senior review"]],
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
      metrics: [["Assigned orders", orders.length], ["Products available", products.length], ["Your role", "Quality inspector"]],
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
      metrics: [["Visible orders", orders.length], ["Products in scope", products.length], ["Your role", "Production supervisor"]],
    };
    if (role === "EMPLOYEE_REPORTER") return {
      title: "Team member home",
      summary: "Report a product or workplace quality concern and follow its status.",
      actions: [
        { title: "Report a quality issue", text: "Describe the issue and add photos", href: "/complaints", icon: AlertTriangle },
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
      metrics: [["Orders in view", orders.length], ["Products in view", products.length], ["Your role", role || "Workspace user"]],
    };
  })();

  // Filtered lists
  const filteredProducts = products.filter(
    (p) => (categoryFilter === "ALL" || p.category_id === categoryFilter || (categoryFilter === "NONE" && !p.category_id)) && (
      p.name.toLowerCase().includes(productSearch.toLowerCase()) ||
      p.sku.toLowerCase().includes(productSearch.toLowerCase()) ||
      (p.material && p.material.toLowerCase().includes(productSearch.toLowerCase())) ||
      (p.category_name || "").toLowerCase().includes(productSearch.toLowerCase()) ||
      (p.category_code || "").toLowerCase().includes(productSearch.toLowerCase()))
  );

  const filteredOrders = orders.filter(
    (o) =>
      o.order_number.toLowerCase().includes(orderSearch.toLowerCase()) ||
      (o.customer_name && o.customer_name.toLowerCase().includes(orderSearch.toLowerCase()))
  );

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

      <WorkspaceFrame profile={user} tenants={tenants} onSwitch={handleSwitchTenant}
        switching={switchingTenant} onLogout={handleLogout}>
        <main className="min-w-0 space-y-6">
      {/* UAT Safe Mode Banner */}
      {(company?.code === "NOBLE_UAT" || user?.tenantName?.includes("UAT")) && (
        <div className="bg-amber-500/15 border-b border-amber-500/30 text-amber-950 px-4 py-2 text-xs font-medium flex items-center justify-between">
          <div className="flex items-center gap-2">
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
            <InlineQCModule
              user={user}
              orders={orders}
              floors={floors}
              showToast={showToast}
              onRefreshOrders={loadData}
            />
          )}
          {/* TAB: MIDLINE QC (CONFIGURABLE SAMPLING - MILESTONE 7) */}
          {activeTab === "midline_qc" && (
            <MidlineQCModule
              user={user}
              orders={orders}
              floors={floors}
              showToast={showToast}
              onRefreshOrders={loadData}
            />
          )}
          {/* TAB: REWORK & REJECTIONS (MILESTONE 6) */}
          {activeTab === "rework" && (
            <ReworkModule
              userRole={user?.roleId}
              companyName={company?.name || user?.tenantName || undefined}
            />
          )}

          {/* TAB: FINAL QC & DISPATCH CLEARANCE (MILESTONE 8) */}
          {activeTab === "final_qc" && (
            <FinalQCModule
              user={user}
              orders={orders}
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
              tenantName={company?.name || user?.tenantName || "Noble Crafts Ltd"}
              userRole={user?.roleId || "QA_MANAGER"}
            />
          )}

          {/* TAB: PRODUCTS & CAD MASTER */}
          {activeTab === "products" && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm">
                <div>
                  <h1 className="text-2xl font-bold text-qa-navy tracking-tight">Product Catalog</h1>
                  <p className="text-sm text-qa-muted mt-1">
                    Manage products, specifications, dimensional tolerances, and CAD blueprints.
                  </p>
                </div>
                {hasPermission(user?.roleId || "", "products:manage") && <button
                  onClick={() => setShowAddProduct(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-qa-navy hover:bg-qa-blue text-white text-sm font-medium shadow-sm transition self-start sm:self-auto"
                >
                  <Plus className="w-4 h-4" />
                  <span>Register Product</span>
                </button>}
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
                        <th className="px-4 py-3 text-left font-bold text-qa-muted uppercase tracking-wider text-[11px]">CAD Blueprints</th>
                        <th className="px-4 py-3 text-right font-bold text-qa-muted uppercase tracking-wider text-[11px]">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-qa-border">
                      {filteredProducts.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-8 text-center text-qa-muted">
                            No products match your criteria.
                          </td>
                        </tr>
                      ) : (
                        filteredProducts.map((p) => (
                          <tr key={p.id} className="hover:bg-slate-50 transition">
                            <td data-label="Product" className="px-4 py-3">
                              <div className="font-mono font-bold text-qa-accent">{p.sku}</div>
                              <div className="font-semibold text-qa-navy mt-0.5">{p.name}</div>
                            </td>
                            <td data-label="Category" className="px-4 py-3 whitespace-nowrap">
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                                {p.category_name || p.category_code || "Uncategorized"}
                              </span>
                            </td>
                            <td data-label="Material & finish" className="px-4 py-3">
                              <div className="font-medium text-qa-navy">{p.material || "Solid Wood"}</div>
                              <div className="text-[11px] text-qa-muted">{p.finish || "Natural Finish"}</div>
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
                                    SHA: {p.current_drawings[0].sha256Checksum.slice(0, 8)}...
                                  </span>
                                </div>
                              ) : (
                                <span className="text-[11px] text-amber-600 font-medium italic">Pending CAD</span>
                              )}
                            </td>
                            <td data-label="Actions" className="px-4 py-3 text-right whitespace-nowrap">
                              <button
                                onClick={() => openCadDrawer(p)}
                                className="px-2.5 py-1 text-xs font-semibold text-qa-accent hover:text-qa-navy hover:bg-slate-100 rounded transition flex items-center gap-1 ml-auto"
                              >
                                <FileCode className="w-3.5 h-3.5" />
                                <span>CAD Specs</span>
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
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
                {hasPermission(user?.roleId || "", "orders:manage") && <button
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
                </button>}
              </div>

              {/* Order Stats */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="bg-qa-surface p-4 rounded-xl border border-qa-border shadow-sm">
                  <div className="text-xs font-semibold text-qa-muted uppercase tracking-wider">Active Orders</div>
                  <div className="text-2xl font-bold text-qa-navy mt-1">{orders.length}</div>
                </div>
                <div className="bg-qa-surface p-4 rounded-xl border border-qa-border shadow-sm">
                  <div className="text-xs font-semibold text-qa-muted uppercase tracking-wider">Pending Inline QC</div>
                  <div className="text-2xl font-bold text-amber-600 mt-1">
                    {orders.filter((o) => o.status === "pending_inline_qc").length}
                  </div>
                </div>
                <div className="bg-qa-surface p-4 rounded-xl border border-qa-border shadow-sm">
                  <div className="text-xs font-semibold text-qa-muted uppercase tracking-wider">In Production</div>
                  <div className="text-2xl font-bold text-qa-accent mt-1">
                    {orders.filter((o) => o.status === "in_production").length}
                  </div>
                </div>
                <div className="bg-qa-surface p-4 rounded-xl border border-qa-border shadow-sm">
                  <div className="text-xs font-semibold text-qa-muted uppercase tracking-wider">Dispatch Clearance</div>
                  <div className="text-2xl font-bold text-qa-success mt-1">
                    {orders.filter((o) => o.status === "dispatch_ready").length}
                  </div>
                </div>
              </div>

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
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-qa-border">
                      {filteredOrders.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-8 text-center text-qa-muted">
                            No production orders found.
                          </td>
                        </tr>
                      ) : (
                        filteredOrders.map((ord) => (
                          <tr key={ord.id} className="hover:bg-slate-50 transition">
                            <td data-label="Order" className="px-4 py-3 font-mono font-bold text-qa-navy">
                              {ord.order_number}
                            </td>
                            <td data-label="Customer" className="px-4 py-3 font-semibold text-qa-navy">
                              {ord.customer_name || "Direct Manufacturing"}
                            </td>
                            <td data-label="Target dispatch" className="px-4 py-3 whitespace-nowrap text-qa-text">
                              {new Date(ord.target_dispatch_date).toLocaleDateString()}
                            </td>
                            <td data-label="Items & batches" className="px-4 py-3">
                              <div className="space-y-1">
                                {ord.items.map((item) => (
                                  <div key={item.id} className="flex items-center gap-2">
                                    <span className="font-mono font-bold text-qa-navy">{item.orderedQuantity}x</span>
                                    <span className="font-medium text-slate-700">{item.productName || item.sku}</span>
                                    {item.batchNumber && (
                                      <span className="text-[10px] font-mono text-qa-muted bg-slate-100 px-1 py-0.2 rounded border border-slate-200">
                                        {item.batchNumber}
                                      </span>
                                    )}
                                  </div>
                                ))}
                              </div>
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
                              {ord.status === "pending_inline_qc" && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                  Awaiting First-5 Inline QC
                                </span>
                              )}
                              {ord.status === "in_production" && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-qa-accent border border-blue-200">
                                  In Production (Midline Eligible)
                                </span>
                              )}
                              {ord.status === "dispatch_ready" && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-qa-success border border-emerald-200">
                                  Final QC Cleared for Dispatch
                                </span>
                              )}
                              { !["pending_inline_qc","in_production","dispatch_ready"].includes(ord.status) &&
                                <span className="font-semibold">{ord.status.replaceAll("_"," ")}</span>}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Role-specific landing page */}
          {activeTab === "overview" && (
            <div className="space-y-7">
              <section className="overview-intro">
                <div className="overview-eyebrow"><ShieldCheck size={16}/> {user?.roleId?.replaceAll("_", " ") || "Quality operations"}</div>
                <h1>{roleHome.title}</h1>
                <p>Welcome{user?.fullName ? `, ${user.fullName.split(" ")[0]}` : ""}. Choose a task to get started.</p>
                <p>{roleHome.summary}</p>
                <div className="overview-company"><Building2 size={16}/>{company?.name || user?.tenantName || "Company workspace"}</div>
              </section>
              <section>
                <div className="section-heading"><div><h2>Your work</h2><p>Shortcuts for your role.</p></div></div>
                <div className="quick-grid">
                  {roleHome.actions.filter(item => canOpenWorkspace(item.href, user?.roleId || "") || (user?.isSuperAdmin && item.href === "/team")).map(({ title, text, href, icon: Icon }) => <Link key={href} href={href} className="quick-card">
                    <span className="quick-icon"><Icon size={21}/></span><span><strong>{title}</strong><small>{text}</small></span>
                    <ExternalLink size={15} className="quick-arrow"/>
                  </Link>)}
                </div>
              </section>
              <section>
                <div className="section-heading"><div><h2>Your workspace</h2><p>Current records and access relevant to your role.</p></div></div>
                <div className="snapshot-grid">
                  {roleHome.metrics.map(([label, count]) =>
                    <div className="snapshot-item" key={label}><span>{label}</span><strong>{count}</strong></div>)}
                </div>
              </section>
            </div>
          )}

          {activeTab === "team" && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-qa-surface border border-qa-border rounded-xl p-5 shadow-sm">
                <div>
                  <h1 className="text-2xl font-bold text-qa-navy tracking-tight">Team Management</h1>
                  <p className="text-sm text-qa-muted mt-1">
                    Manage company personnel, assign factory floors, and configure roles.
                  </p>
                </div>
                {(user?.isSuperAdmin || hasPermission(user?.roleId || "", "company:manage_users")) && <button
                  onClick={() => setShowInviteModal(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-qa-navy hover:bg-qa-blue text-white text-sm font-medium shadow-sm transition self-start sm:self-auto"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Invite Member</span>
                </button>}
              </div>

              <div className="bg-qa-surface border border-qa-border rounded-xl shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-qa-border text-xs">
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
                          <td className="px-4 py-3 font-semibold text-qa-navy">{m.full_name} ({m.email})</td>
                          <td className="px-4 py-3 font-mono font-bold text-qa-accent">{m.role_id}</td>
                          <td className="px-4 py-3">{m.assigned_floors?.map((f) => f.code).join(", ") || "All Floors"}</td>
                          <td className={`px-4 py-3 font-semibold ${m.membership_status==="active"?"text-emerald-700":"text-amber-700"}`}>{m.membership_status.toUpperCase()}</td>
                          <td className="px-4 py-3">{(user?.isSuperAdmin || hasPermission(user?.roleId || "", "company:manage_users")) &&
                            <button type="button" className="border border-qa-border bg-white px-3 py-2 text-qa-navy" onClick={()=>{
                              setEditingUser(m);setEditRoleId(m.role_id);
                              setEditStatus(m.membership_status as "active"|"suspended"|"inactive");
                              setEditFloorIds(m.assigned_floors.map(f=>f.id));setEditUserError("");
                            }}>Edit member</button>}</td>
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
                  <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[11px] font-bold rounded">
                    ISO 9001 / Non-Repudiation Active
                  </span>
                </div>

                <div className="p-4 bg-slate-900 rounded-lg border border-slate-700 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-inner">
                  <div>
                    <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 block mb-0.5">
                      Burned Watermark Text
                    </span>
                    <span className="font-mono font-bold text-sm text-emerald-400 tracking-wide">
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
                      <span className="font-bold text-sm text-qa-navy">{company?.name || "Noble Art & Craft House"}</span>
                    </div>
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <span className="text-qa-muted block text-[11px] mb-0.5">Organization Identifier (Tenant)</span>
                      <span className="font-bold text-sm font-mono text-qa-navy">{company?.code || "NOBLE_CRAFTS"}</span>
                    </div>
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <span className="text-qa-muted block text-[11px] mb-0.5">QA Contact Email</span>
                      <span className="font-medium text-sm text-qa-navy">{company?.email || "qa@noblecrafts.com"}</span>
                    </div>
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <span className="text-qa-muted block text-[11px] mb-0.5">Plant Telephone</span>
                      <span className="font-medium text-sm text-qa-navy">{company?.phone || "+91 291 2740000"}</span>
                    </div>
                    <div className="md:col-span-2 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <span className="text-qa-muted block text-[11px] mb-0.5">Manufacturing Facility Address</span>
                      <span className="font-medium text-sm text-qa-navy">
                        {company?.address || "Industrial Area Phase II, Jodhpur, Rajasthan 342001, India"}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "floors" && <FloorManager floors={floors}
            canManage={hasPermission(user?.roleId || "", "company:manage_floors")} refresh={loadData}/>}
        </main>

      {/* CAD DRAWINGS & SPEC SHEET DRAWER */}
      {selectedProductForCad && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex justify-end">
          <div className="bg-qa-surface w-full max-w-2xl h-full shadow-2xl flex flex-col border-l border-qa-border overflow-hidden">
            {/* Header */}
            <div className="p-5 border-b border-qa-border bg-qa-navy text-white flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-qa-accent bg-blue-900/60 px-2 py-0.5 rounded border border-blue-500/30">
                    {selectedProductForCad.sku}
                  </span>
                  <span className="text-xs text-slate-300">Technical Blueprint & CAD Version History</span>
                </div>
                <h2 className="text-base font-bold mt-1 tracking-tight">{selectedProductForCad.name}</h2>
              </div>
              <button
                onClick={() => setSelectedProductForCad(null)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-qa-blue transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* Technical Specifications Summary Box */}
              <div className="bg-qa-bg border border-qa-border rounded-lg p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <span className="text-qa-muted block">Material</span>
                  <span className="font-semibold text-qa-navy">{selectedProductForCad.material || "Solid Wood"}</span>
                </div>
                <div>
                  <span className="text-qa-muted block">Finish</span>
                  <span className="font-semibold text-qa-navy">{selectedProductForCad.finish || "Standard"}</span>
                </div>
                <div>
                  <span className="text-qa-muted block">Dimensions (L×W×H)</span>
                  <span className="font-semibold font-mono text-qa-navy">
                    {selectedProductForCad.length_mm} × {selectedProductForCad.width_mm} × {selectedProductForCad.height_mm} mm
                  </span>
                </div>
                <div>
                  <span className="text-qa-muted block">Tolerance (mm)</span>
                  <span className="font-semibold font-mono text-qa-accent">
                    ±{Number(selectedProductForCad.tolerance_mm).toFixed(2)} mm
                  </span>
                </div>
              </div>

              <ProductDimensionPreview
                sku={selectedProductForCad.sku}
                length={selectedProductForCad.length_mm}
                width={selectedProductForCad.width_mm}
                height={selectedProductForCad.height_mm}
                tolerance={selectedProductForCad.tolerance_mm}
              />

              {/* Version History & Drawing Files */}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-bold text-xs uppercase tracking-wider text-qa-navy">
                    Technical Drawing Version History
                  </h3>
                  {hasPermission(user?.roleId || "", "cad:manage") && <button
                    onClick={() => {
                      setDwgNumber(`DWG-${selectedProductForCad.sku}`);
                      setDwgTitle(`CAD Blueprint - ${selectedProductForCad.name}`);
                      setDwgVersion(`v${(productDrawingsList.length + 1).toFixed(1)}`);
                      setShowUploadDrawing(true);
                    }}
                    className="text-xs font-semibold text-qa-accent hover:underline flex items-center gap-1"
                  >
                    <UploadCloud className="w-3.5 h-3.5" />
                    <span>Upload New Version</span>
                  </button>}
                </div>

                <div className="space-y-2.5">
                  {productDrawingsList.length === 0 ? (
                    <div className="p-4 bg-qa-bg rounded-lg border border-qa-border text-center text-xs text-qa-muted">
                      No CAD drawing versions registered for this product yet.
                    </div>
                  ) : (
                    productDrawingsList.map((dwg, index) => (
                      <div
                        key={dwg.id}
                        className={`p-3.5 rounded-lg border text-xs flex flex-col gap-2 transition ${
                          dwg.is_current
                            ? "bg-blue-50/50 border-qa-accent/40 shadow-sm"
                            : "bg-qa-bg border-qa-border opacity-75"
                        }`}
                      >
                        <div className="flex items-start justify-between">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-qa-navy">{dwg.drawing_number}</span>
                              <span
                                className={`px-1.5 py-0.2 rounded font-mono text-[10px] font-bold ${
                                  dwg.is_current
                                    ? "bg-emerald-100 text-qa-success"
                                    : "bg-slate-200 text-slate-700"
                                }`}
                              >
                                {dwg.version} {dwg.is_current && "(CURRENT)"}
                              </span>
                            </div>
                            <div className="text-qa-navy font-medium mt-0.5">{dwg.title}</div>
                          </div>
                          <span className="text-[10px] text-qa-muted">
                            {new Date(dwg.created_at).toLocaleDateString()}
                          </span>
                        </div>

                        {/* File Details & Download Link */}
                        <div className="flex items-center justify-between text-[11px] text-qa-navy bg-white/70 p-2 rounded border border-slate-200">
                          <div className="flex items-center gap-1.5 truncate">
                            <FileText className="w-3.5 h-3.5 text-qa-accent shrink-0" />
                            <span className="font-medium truncate">{dwg.file_name || `${dwg.drawing_number}.pdf`}</span>
                            {dwg.file_size_bytes ? (
                              <span className="text-[10px] text-qa-muted shrink-0">
                                ({(dwg.file_size_bytes / 1024).toFixed(1)} KB)
                              </span>
                            ) : null}
                          </div>
                          <a
                            href={dwg.file_url?.startsWith("/api/") ? dwg.file_url : `/api/products/${selectedProductForCad.id}/drawings/${dwg.id}/view`}
                            target="_blank"
                            rel="noreferrer"
                            download={dwg.file_name || `${dwg.drawing_number}.pdf`}
                            className="inline-flex items-center gap-1 text-[10px] font-bold text-qa-accent hover:underline shrink-0 ml-2"
                          >
                            <Download className="w-3 h-3" />
                            View / Download
                          </a>
                        </div>

                        {/* SHA-256 Non-Repudiation Checksum */}
                        {dwg.file_name && /\.dxf$/i.test(dwg.file_name) && <DxfReview
                          url={`/api/products/${selectedProductForCad.id}/drawings/${dwg.id}/view`}
                          previousReview={productDrawingsList.slice(index + 1).find(d => d.drawing_number === dwg.drawing_number)?.metadata?.dimensionReview}
                          catalog={{ length: selectedProductForCad.length_mm, width: selectedProductForCad.width_mm,
                            height: selectedProductForCad.height_mm, tolerance: selectedProductForCad.tolerance_mm }}
                        />}
                        <div className="bg-slate-900 text-slate-300 font-mono text-[10px] p-2 rounded flex items-center justify-between border border-slate-700">
                          <span className="text-emerald-400 font-bold shrink-0 mr-2">SHA-256:</span>
                          <span className="truncate">{dwg.sha256_checksum}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Upload Modal Drawer Inside */}
            {showUploadDrawing && (
              <div className="p-5 border-t border-qa-border bg-slate-50 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="font-bold text-xs text-qa-navy">Upload New CAD Version</h4>
                    <p className="text-[10px] text-qa-muted">Attach technical blueprint (PDF, DXF, SVG, DWG) for SHA-256 cryptographic registration.</p>
                  </div>
                  <button onClick={() => setShowUploadDrawing(false)} className="text-qa-muted hover:text-qa-navy">
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <form onSubmit={handleUploadDrawing} className="grid grid-cols-2 gap-3 text-xs">
                  {/* File Upload Zone */}
                  <div className="col-span-2">
                    <label className="font-semibold block mb-1">
                      CAD Blueprint File <span className="text-qa-accent font-normal">(PDF, DXF, SVG, DWG, PNG, JPG)</span>
                    </label>
                    <div className="relative border-2 border-dashed border-slate-300 hover:border-qa-accent rounded-lg p-3.5 bg-white transition flex flex-col items-center justify-center text-center cursor-pointer group">
                      <input
                        type="file"
                        accept=".pdf,.dxf,.svg,.dwg,.png,.jpg,.jpeg"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          setCadFileBase64("");
                          setSelectedCadFile(file);

                          // Auto-fill drawing title from file name if empty
                          if (!dwgTitle) {
                            const nameWithoutExt = file.name.replace(/\.[^/.]+$/, "");
                            setDwgTitle(`CAD Blueprint - ${nameWithoutExt}`);
                          }
                          // Auto-fill drawing number if empty
                          if (!dwgNumber && selectedProductForCad) {
                            setDwgNumber(`DWG-${selectedProductForCad.sku}-${dwgVersion.replace(/\./g, "")}`);
                          }

                          const reader = new FileReader();
                          reader.onload = () => {
                            const result = reader.result as string;
                            const base64 = result.includes(",") ? result.split(",")[1] : result;
                            setCadFileBase64(base64);
                          };
                          reader.readAsDataURL(file);
                        }}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                      />
                      <UploadCloud className="w-7 h-7 text-qa-accent mb-1 group-hover:scale-110 transition-transform" />
                      {selectedCadFile ? (
                        <div className="space-y-0.5">
                          <p className="font-bold text-qa-navy text-xs truncate max-w-sm">
                            {selectedCadFile.name}
                          </p>
                          <p className="text-[10px] text-emerald-600 font-medium">
                            {(selectedCadFile.size / 1024).toFixed(1)} KB • Ready for cryptographic hashing
                          </p>
                        </div>
                      ) : (
                        <div>
                          <p className="font-semibold text-qa-navy text-xs">Click or drag CAD drawing here to upload</p>
                          <p className="text-[10px] text-qa-muted mt-0.5">Supports PDF blueprints, DXF vector, SVG, DWG, PNG, or JPEG</p>
                        </div>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="font-semibold block mb-1">Drawing Number</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. DWG-TBL-001-V2"
                      value={dwgNumber}
                      onChange={(e) => setDwgNumber(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-white border border-qa-border rounded"
                    />
                  </div>
                  <div>
                    <label className="font-semibold block mb-1">Version</label>
                    <input
                      type="text"
                      required
                      placeholder="v2.0"
                      value={dwgVersion}
                      onChange={(e) => setDwgVersion(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-white border border-qa-border rounded font-mono"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="font-semibold block mb-1">Title / Drawing Description</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. CAD Blueprint with R15 Edge Curves & 35mm Tabletop Thickness"
                      value={dwgTitle}
                      onChange={(e) => setDwgTitle(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-white border border-qa-border rounded"
                    />
                  </div>
                  <div className="col-span-2 pt-2 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowUploadDrawing(false)}
                      className="px-3 py-1.5 rounded text-qa-muted hover:text-qa-navy"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={uploadingDrawing}
                      className="px-4 py-1.5 bg-qa-navy text-white font-bold rounded flex items-center gap-1.5 hover:bg-slate-800 transition shadow-sm"
                    >
                      {uploadingDrawing && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                      <span>{uploadingDrawing ? "Hashing & Saving..." : "Save Drawing Version"}</span>
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: ADD PRODUCT */}
      {editingUser && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/50 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="edit-member-title" className="max-h-[90dvh] w-full max-w-lg overflow-y-auto border bg-white p-5">
            <h2 id="edit-member-title" className="text-lg font-bold">Edit {editingUser.full_name}</h2>
            <form onSubmit={handleSaveMember} className="mt-4 space-y-3 text-sm">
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
                <SearchSelect label="Customer" required value={orderCustId} onChange={setOrderCustId} options={customers.map(c=>({value:c.id,label:c.name+" ("+c.code+")"}))}/>
              </div>
              <button type="button" className="font-semibold text-blue-700 underline"
                onClick={()=>{setCustomerError("");setShowAddCustomer(true);}}>+ Create customer</button>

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

              {/* Order Items Section */}
              <div>
                <label className="font-semibold text-qa-text block mb-1">Order Line Items</label>
                <div className="space-y-3 p-3 bg-qa-bg rounded-lg border border-qa-border">
                  {orderItemsInput.map((item, idx) => (
                    <div key={idx} className="space-y-3 border-b border-qa-border pb-3">
                    <div className="flex items-center gap-2 w-full min-w-0">
                      <div className="min-w-0 flex-1"><SearchSelect label={`Product line ${idx+1}`} required value={item.productId}
                        onChange={value=>setOrderItemsInput(current=>current.map((line,i)=>i===idx?{...line,productId:value}:line))}
                        options={products.map(p=>({value:p.id,label:`${p.sku} · ${p.name}`}))}/></div>
                      <input
                        type="number"
                        min="1"
                        required
                        aria-label={`Quantity for product line ${idx+1}`}
                        value={item.quantity}
                        onChange={(e) => {
                          const updated = [...orderItemsInput];
                          updated[idx].quantity = Number(e.target.value);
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
                    <RoutingFields value={item.routing} onChange={routing=>setOrderItemsInput(current=>
                      current.map((line,i)=>i===idx?{...line,routing}:line))}/>
                    </div>
                  ))}
                  {!products.length&&<p role="status" className="text-sm text-slate-600">Register a product before scheduling an order.</p>}
                  <button
                    type="button"
                    onClick={() => {
                      setOrderItemsInput(current=>[...current,{productId:"",quantity:1,batch:"",routing:emptyRouting()}]);
                    }}
                    disabled={!products.length}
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
      </WorkspaceFrame>
    </div>
  );
}
