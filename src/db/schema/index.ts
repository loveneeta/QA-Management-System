import { pgTable, uuid, varchar, text, boolean, timestamp, jsonb, integer, numeric, bigint } from "drizzle-orm/pg-core";

// 1. Companies (Tenants)
export const companies = pgTable("companies", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: varchar("code", { length: 30 }).unique().notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  domain: varchar("domain", { length: 255 }),
  logoUrl: varchar("logo_url", { length: 255 }),
  watermarkText: varchar("watermark_text", { length: 100 }),
  address: text("address"),
  phone: varchar("phone", { length: 50 }),
  email: varchar("email", { length: 255 }),
  storageAllocationMb: integer("storage_allocation_mb").notNull().default(5120),
  status: varchar("status", { length: 20 }).notNull().default("active"),
  settings: jsonb("settings").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// 2. Users Master
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: varchar("email", { length: 255 }).unique().notNull(),
  passwordHash: varchar("password_hash", { length: 255 }).notNull(),
  fullName: varchar("full_name", { length: 255 }).notNull(),
  phone: varchar("phone", { length: 50 }),
  status: varchar("status", { length: 20 }).notNull().default("active"),
  mfaEnabled: boolean("mfa_enabled").notNull().default(false),
  mfaSecret: varchar("mfa_secret", { length: 255 }),
  termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
  termsVersion: varchar("terms_version", { length: 20 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// 3. Roles Master
export const roles = pgTable("roles", {
  id: varchar("id", { length: 50 }).primaryKey(),
  name: varchar("name", { length: 100 }).notNull(),
  description: text("description"),
  permissions: jsonb("permissions").notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 4. Tenant Memberships
export const tenantMemberships = pgTable("tenant_memberships", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  userId: uuid("user_id").notNull().references(() => users.id),
  roleId: varchar("role_id", { length: 50 }).notNull().references(() => roles.id),
  status: varchar("status", { length: 20 }).notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// 5. Factory Floors
export const factoryFloors = pgTable("factory_floors", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  name: varchar("name", { length: 100 }).notNull(),
  code: varchar("code", { length: 50 }).notNull(),
  description: text("description"),
  status: varchar("status", { length: 20 }).notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 6. Factory Departments
export const factoryDepartments = pgTable("factory_departments", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  floorId: uuid("floor_id").references(() => factoryFloors.id),
  name: varchar("name", { length: 100 }).notNull(),
  code: varchar("code", { length: 50 }).notNull(),
  description: text("description"),
  status: varchar("status", { length: 20 }).notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 7. User Floor Assignments
export const userFloorAssignments = pgTable("user_floor_assignments", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  userId: uuid("user_id").notNull().references(() => users.id),
  floorId: uuid("floor_id").notNull().references(() => factoryFloors.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 8. Product Categories (M3)
export const productCategories = pgTable("product_categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  name: varchar("name", { length: 100 }).notNull(),
  code: varchar("code", { length: 50 }).notNull(),
  description: text("description"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 9. Products Master (M3)
export const products = pgTable("products", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  categoryId: uuid("category_id").references(() => productCategories.id),
  sku: varchar("sku", { length: 100 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  material: varchar("material", { length: 100 }),
  finish: varchar("finish", { length: 100 }),
  lengthMm: integer("length_mm"),
  widthMm: integer("width_mm"),
  heightMm: integer("height_mm"),
  toleranceMm: numeric("tolerance_mm", { precision: 5, scale: 2 }).default("2.00"),
  status: varchar("status", { length: 20 }).notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// 10. Product Drawings / CAD & Technical Specs (M3)
export const productDrawings = pgTable("product_drawings", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  productId: uuid("product_id").notNull().references(() => products.id),
  drawingNumber: varchar("drawing_number", { length: 100 }).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  version: varchar("version", { length: 20 }).notNull().default("v1.0"),
  fileUrl: text("file_url").notNull(),
  fileName: varchar("file_name", { length: 255 }).notNull(),
  fileSizeBytes: integer("file_size_bytes").notNull(),
  mimeType: varchar("mime_type", { length: 100 }).notNull(),
  sha256Checksum: varchar("sha256_checksum", { length: 64 }).notNull(),
  isCurrent: boolean("is_current").notNull().default(true),
  metadata: jsonb("metadata").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 11. Customers Master (M3)
export const customers = pgTable("customers", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  code: varchar("code", { length: 50 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  contactEmail: varchar("contact_email", { length: 255 }),
  phone: varchar("phone", { length: 50 }),
  address: text("address"),
  status: varchar("status", { length: 20 }).notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 12. Production Orders (M3)
export const productionOrders = pgTable("production_orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  customerId: uuid("customer_id").references(() => customers.id),
  orderNumber: varchar("order_number", { length: 100 }).notNull(),
  orderDate: timestamp("order_date", { withTimezone: true }).notNull().defaultNow(),
  targetDispatchDate: timestamp("target_dispatch_date", { withTimezone: true }).notNull(),
  priority: varchar("priority", { length: 20 }).notNull().default("standard"),
  status: varchar("status", { length: 30 }).notNull().default("draft"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// 13. Production Order Items (M3)
export const productionOrderItems = pgTable("production_order_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  orderId: uuid("order_id").notNull().references(() => productionOrders.id),
  productId: uuid("product_id").notNull().references(() => products.id),
  orderedQuantity: integer("ordered_quantity").notNull(),
  batchNumber: varchar("batch_number", { length: 100 }),
  status: varchar("status", { length: 30 }).notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 14. QC Checklists Master (M4)
export const qcChecklists = pgTable("qc_checklists", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  categoryId: uuid("category_id").references(() => productCategories.id),
  productId: uuid("product_id").references(() => products.id),
  stage: varchar("stage", { length: 30 }).notNull().default("inline"),
  title: varchar("title", { length: 255 }).notNull(),
  items: jsonb("items").notNull().default([]), // array of { id, name, type: checklist | measurement, nominalMm?, toleranceMm? }
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 15. QC Inspections Master (M4 - Inline QC First 5 Engine)
export const qcInspections = pgTable("qc_inspections", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  stage: varchar("stage", { length: 30 }).notNull().default("inline"),
  orderId: uuid("order_id").notNull().references(() => productionOrders.id),
  orderItemId: uuid("order_item_id").notNull().references(() => productionOrderItems.id),
  productId: uuid("product_id").notNull().references(() => products.id),
  drawingId: uuid("drawing_id").references(() => productDrawings.id),
  inspectorId: uuid("inspector_id").notNull().references(() => users.id),
  floorId: uuid("floor_id").references(() => factoryFloors.id),
  departmentId: uuid("department_id").references(() => factoryDepartments.id),
  inspectionNumber: varchar("inspection_number", { length: 100 }).notNull(),
  status: varchar("status", { length: 30 }).notNull().default("draft"),
  inspectedQuantity: integer("inspected_quantity").notNull().default(5),
  acceptedQuantity: integer("accepted_quantity").notNull().default(0),
  reworkQuantity: integer("rework_quantity").notNull().default(0),
  rejectedQuantity: integer("rejected_quantity").notNull().default(0),
  parentInspectionId: uuid("parent_inspection_id"),
  reworkOrderId: uuid("rework_order_id"),
  isReinspection: boolean("is_reinspection").notNull().default(false),
  samplingRuleType: varchar("sampling_rule_type", { length: 30 }),
  samplingRuleId: uuid("sampling_rule_id"),
  samplingReason: text("sampling_reason"),
  productionProgressPct: integer("production_progress_pct"),
  polishingSequenceId: uuid("polishing_sequence_id"),
  notes: text("notes"),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  approvedBy: uuid("approved_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// 16. QC Inspection Checklist & Measurement Items (M4)
export const qcInspectionItems = pgTable("qc_inspection_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  inspectionId: uuid("inspection_id").notNull().references(() => qcInspections.id),
  pieceNumber: integer("piece_number").notNull().default(1),
  itemName: varchar("item_name", { length: 255 }).notNull(),
  itemType: varchar("item_type", { length: 50 }).notNull().default("checklist"),
  result: varchar("20").notNull().default("pass"), // 'pass' | 'fail' | 'na'
  measuredValue: numeric("measured_value", { precision: 8, scale: 2 }),
  nominalValue: numeric("nominal_value", { precision: 8, scale: 2 }),
  toleranceMm: numeric("tolerance_mm", { precision: 5, scale: 2 }),
  unit: varchar("unit", { length: 20 }).default("mm"),
  remarks: text("remarks"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 17. QC Defects & CAD Annotations (M4)
export const qcDefects = pgTable("qc_defects", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  inspectionId: uuid("inspection_id").notNull().references(() => qcInspections.id),
  pieceNumber: integer("piece_number").notNull().default(1),
  defectCode: varchar("defect_code", { length: 50 }).notNull(),
  defectCategory: varchar("defect_category", { length: 100 }).notNull(),
  severity: varchar("severity", { length: 20 }).notNull().default("minor"), // 'minor' | 'major' | 'critical'
  description: text("description").notNull(),
  actionRecommended: varchar("action_recommended", { length: 30 }).notNull().default("rework"), // 'rework' | 'scrap_reject' | 'concession'
  cadX: numeric("cad_x", { precision: 6, scale: 2 }),
  cadY: numeric("cad_y", { precision: 6, scale: 2 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 18. QC Evidence (M5 Camera & Evidence Security)
export const qcEvidence = pgTable("qc_evidence", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  inspectionId: uuid("inspection_id").notNull().references(() => qcInspections.id),
  orderId: uuid("order_id").references(() => productionOrders.id),
  orderItemId: uuid("order_item_id").references(() => productionOrderItems.id),
  pieceNumber: integer("piece_number"), // 1..5 for inline, or null
  defectId: uuid("defect_id").references(() => qcDefects.id),
  reworkOrderId: uuid("rework_order_id"),
  inspectionItemId: uuid("inspection_item_id").references(() => qcInspectionItems.id),
  evidenceType: varchar("evidence_type", { length: 50 }).notNull().default("inspection_photo"), // 'inspection_photo' | 'defect_photo' | 'rework_before' | 'rework_after'
  originalFilePath: text("original_file_path").notNull(),
  watermarkedFilePath: text("watermarked_file_path").notNull(),
  fileName: varchar("file_name", { length: 255 }).notNull(),
  fileSizeBytes: integer("file_size_bytes").notNull(),
  mimeType: varchar("mime_type", { length: 100 }).notNull().default("image/jpeg"),
  sha256Original: varchar("sha256_original", { length: 64 }).notNull(),
  sha256Watermarked: varchar("sha256_watermarked", { length: 64 }).notNull(),
  deviceCapturedAt: timestamp("device_captured_at", { withTimezone: true }).notNull(),
  serverReceivedAt: timestamp("server_received_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  watermarkTextBurned: text("watermark_text_burned").notNull(),
  metadata: jsonb("metadata").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 19. Sessions
export const sessions = pgTable("sessions", {
  id: varchar("id", { length: 64 }).primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id),
  tenantId: uuid("tenant_id").references(() => companies.id),
  roleId: varchar("role_id", { length: 50 }).references(() => roles.id),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  userAgent: text("user_agent"),
  ipAddress: varchar("ip_address", { length: 45 }),
});

// 20. Password Reset Tokens
export const passwordResetTokens = pgTable("password_reset_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id),
  tokenHash: varchar("token_hash", { length: 64 }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 21. Audit Logs
export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").references(() => companies.id),
  userId: uuid("user_id").references(() => users.id),
  actorRole: varchar("actor_role", { length: 50 }),
  action: varchar("action", { length: 100 }).notNull(),
  entityType: varchar("entity_type", { length: 100 }).notNull(),
  entityId: varchar("entity_id", { length: 100 }),
  changes: jsonb("changes"),
  ipAddress: varchar("ip_address", { length: 45 }),
  correlationId: varchar("correlation_id", { length: 100 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 22. Rework Orders (Milestone 6)
export const reworkOrders = pgTable("rework_orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  reworkNumber: varchar("rework_number", { length: 50 }).notNull(),
  originalInspectionId: uuid("original_inspection_id").notNull().references(() => qcInspections.id),
  defectId: uuid("defect_id").references(() => qcDefects.id),
  orderId: uuid("order_id").notNull().references(() => productionOrders.id),
  orderItemId: uuid("order_item_id").notNull().references(() => productionOrderItems.id),
  productId: uuid("product_id").notNull().references(() => products.id),
  pieceNumber: integer("piece_number"),
  defectCategory: varchar("defect_category", { length: 100 }).notNull(),
  defectDescription: text("defect_description").notNull(),
  defectLocation: varchar("defect_location", { length: 255 }),
  affectedQuantity: integer("affected_quantity").notNull().default(1),
  severity: varchar("severity", { length: 20 }).notNull().default("major"),
  departmentId: uuid("department_id").references(() => factoryDepartments.id),
  assignedToUserId: uuid("assigned_to_user_id").references(() => users.id),
  assignedDate: timestamp("assigned_date", { withTimezone: true }),
  targetCompletionDate: timestamp("target_completion_date", { withTimezone: true }),
  reworkStatus: varchar("rework_status", { length: 50 }).notNull().default("open"), // open, assigned, in_progress, completed, awaiting_reinspection, reinspection_passed, reinspection_failed, rejected, closed
  reworkNotes: text("rework_notes"),
  reinspectionId: uuid("reinspection_id").references(() => qcInspections.id),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  completedBy: uuid("completed_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// 23. Rework Events Log (Milestone 6 - Append Only)
export const reworkEvents = pgTable("rework_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  reworkOrderId: uuid("rework_order_id").notNull().references(() => reworkOrders.id),
  fromStatus: varchar("from_status", { length: 50 }),
  toStatus: varchar("to_status", { length: 50 }).notNull(),
  actorId: uuid("actor_id").notNull().references(() => users.id),
  action: varchar("action", { length: 50 }).notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 24. QC Rejections Master (Milestone 6)
export const qcRejections = pgTable("qc_rejections", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  rejectionNumber: varchar("rejection_number", { length: 50 }).notNull(),
  inspectionId: uuid("inspection_id").notNull().references(() => qcInspections.id),
  defectId: uuid("defect_id").references(() => qcDefects.id),
  orderId: uuid("order_id").notNull().references(() => productionOrders.id),
  orderItemId: uuid("order_item_id").notNull().references(() => productionOrderItems.id),
  productId: uuid("product_id").notNull().references(() => products.id),
  quantity: integer("quantity").notNull().default(1),
  reason: text("reason").notNull(),
  severity: varchar("severity", { length: 20 }).notNull().default("critical"),
  dispositionStatus: varchar("disposition_status", { length: 50 }).notNull().default("pending_disposition"), // pending_disposition, scrap, return_to_vendor, downgrade, authorized_disposition
  dispositionNotes: text("disposition_notes"),
  dispositionedBy: uuid("dispositioned_by").references(() => users.id),
  dispositionedAt: timestamp("dispositioned_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 25. QC Sampling Rules (Milestone 7 - Configurable Sampling)
export const qcSamplingRules = pgTable("qc_sampling_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  stage: varchar("stage", { length: 30 }).notNull().default("midline"), // 'midline' | 'final'
  name: varchar("name", { length: 100 }).notNull(),
  ruleType: varchar("rule_type", { length: 30 }).notNull(), // 'fixed_quantity' | 'percentage' | 'batch' | 'milestone' | 'manual'
  fixedQuantity: integer("fixed_quantity"),
  percentage: numeric("percentage", { precision: 5, scale: 2 }),
  batchSampleSize: integer("batch_sample_size"),
  milestonePercentage: integer("milestone_percentage"),
  isDefault: boolean("is_default").notNull().default(false),
  description: text("description"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// 26. QC Polishing Sequences (Milestone 7 - Configurable Polishing Sequence)
export const qcPolishingSequences = pgTable("qc_polishing_sequences", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  productId: uuid("product_id").references(() => products.id),
  stepNumber: integer("step_number").notNull(),
  stepName: varchar("step_name", { length: 100 }).notNull(),
  processType: varchar("process_type", { length: 50 }).notNull().default("polishing"), // 'sanding' | 'staining' | 'sealing' | 'coating' | 'polishing' | 'buffing'
  gritOrMaterial: varchar("grit_or_material", { length: 100 }),
  cureTimeHours: numeric("cure_time_hours", { precision: 4, scale: 1 }),
  inspectionCriteria: text("inspection_criteria").notNull(),
  isMandatory: boolean("is_mandatory").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});


// 27. QC Dispatch Clearances (Milestone 8 - Final QC & Dispatch Gates)
export const qcDispatchClearances = pgTable("qc_dispatch_clearances", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  clearanceNumber: varchar("clearance_number", { length: 50 }).notNull(),
  inspectionId: uuid("inspection_id").notNull().references(() => qcInspections.id),
  orderId: uuid("order_id").notNull().references(() => productionOrders.id),
  orderItemId: uuid("order_item_id").notNull().references(() => productionOrderItems.id),
  productId: uuid("product_id").notNull().references(() => products.id),
  approvedBy: uuid("approved_by").notNull().references(() => users.id),
  clearedQuantity: integer("cleared_quantity").notNull(),
  dispatchedQuantity: integer("dispatched_quantity").notNull().default(0),
  status: varchar("status", { length: 50 }).notNull().default("eligible"), // eligible, partially_dispatched, dispatched, revoked
  packagingVerified: boolean("packaging_verified").notNull().default(false),
  labelingVerified: boolean("labeling_verified").notNull().default(false),
  customerRequirementsVerified: boolean("customer_requirements_verified").notNull().default(false),
  notes: text("notes"),
  clearedAt: timestamp("cleared_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// 28. QC Dispatch Shipments (Milestone 8 - Quantity-based Dispatch Log)
export const qcDispatchShipments = pgTable("qc_dispatch_shipments", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => companies.id),
  clearanceId: uuid("clearance_id").notNull().references(() => qcDispatchClearances.id),
  shipmentNumber: varchar("shipment_number", { length: 50 }).notNull(),
  waybillOrTracking: varchar("waybill_or_tracking", { length: 100 }),
  carrierName: varchar("carrier_name", { length: 100 }),
  quantityShipped: integer("quantity_shipped").notNull(),
  destinationAddress: text("destination_address"),
  dispatchedBy: uuid("dispatched_by").notNull().references(() => users.id),
  dispatchedAt: timestamp("dispatched_at", { withTimezone: true }).notNull().defaultNow(),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 29. Rate Limit Entries (Milestone 11 - Atomic Distributed Multi-Instance Rate Limiting)
export const rateLimitEntries = pgTable("rate_limit_entries", {
  key: varchar("key", { length: 255 }).primaryKey(),
  count: integer("count").notNull().default(1),
  windowStartMs: bigint("window_start_ms", { mode: "number" }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

// 30. Live Messages (Neon Realtime - Table with primary key, RLS disabled for Realtime engine)
export const liveMessages = pgTable("live_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  channel: varchar("channel", { length: 100 }).notNull(),
  content: text("content").notNull(),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export type LiveMessage = typeof liveMessages.$inferSelect;
export type NewLiveMessage = typeof liveMessages.$inferInsert;

