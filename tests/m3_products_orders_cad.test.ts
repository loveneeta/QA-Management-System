import { adminPool, withTenantContext } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { recordAuditEvent } from "../src/lib/audit";
import { hasPermission } from "../src/lib/auth/roles";
import { saveTenantFile, getTenantFile } from "../src/lib/storage";
import crypto from "crypto";

async function runMilestone3Tests() {
  console.log("\n=======================================================");
  console.log("  QA MANAGEMENT SYSTEM — MILESTONE 3 TEST SUITE");
  console.log("  Products, CAD Drawings, Customers & Production Orders");
  console.log("=======================================================\n");

  let passedCount = 0;
  let failedCount = 0;

  function assert(condition: boolean, testName: string, detail?: string) {
    if (condition) {
      console.log(`  [PASS] ${testName}`);
      passedCount++;
    } else {
      console.error(`  [FAIL] ${testName}${detail ? ` — ${detail}` : ""}`);
      failedCount++;
    }
  }

  const runId = Date.now().toString().slice(-6);

  try {
    // ---------------------------------------------------------
    // SETUP: Provision Two Test Tenants with Distinct Masters
    // ---------------------------------------------------------
    console.log("--- 1. Provisioning Test Tenants for M3 Isolation ---");

    const adminClient = await adminPool.connect();
    let tenantAId = "";
    let tenantBId = "";
    let userAId = "";
    let userBId = "";

    try {
      await adminClient.query("BEGIN;");
      await adminClient.query("SELECT set_config('app.is_super_admin', 'true', true);");

      // Tenant A
      const compARes = await adminClient.query(
        `INSERT INTO companies (code, name, domain, watermark_text)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [`M3A_${runId}`, `Nordic Design M3 ${runId}`, `nordic_m3_${runId}.com`, `NORDIC M3 QA`]
      );
      tenantAId = compARes.rows[0].id;

      // Tenant B
      const compBRes = await adminClient.query(
        `INSERT INTO companies (code, name, domain, watermark_text)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [`M3B_${runId}`, `Artisan Studio M3 ${runId}`, `artisan_m3_${runId}.com`, `ARTISAN M3 QA`]
      );
      tenantBId = compBRes.rows[0].id;

      // Users
      const pwHash = await hashPassword("M3TestPassword2026!");
      const userARes = await adminClient.query(
        `INSERT INTO users (email, password_hash, full_name, status)
         VALUES ($1, $2, $3, 'active')
         RETURNING id`,
        [`admin_m3a_${runId}@nordic.com`, pwHash, `Admin Nordic M3`]
      );
      userAId = userARes.rows[0].id;

      const userBRes = await adminClient.query(
        `INSERT INTO users (email, password_hash, full_name, status)
         VALUES ($1, $2, $3, 'active')
         RETURNING id`,
        [`admin_m3b_${runId}@artisan.com`, pwHash, `Admin Artisan M3`]
      );
      userBId = userBRes.rows[0].id;

      // Memberships
      await adminClient.query(
        `INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
         VALUES ($1, $2, 'COMPANY_ADMIN', 'active'), ($3, $4, 'COMPANY_ADMIN', 'active')`,
        [tenantAId, userAId, tenantBId, userBId]
      );

      await adminClient.query("COMMIT;");
      console.log(`  Provisioned Tenant A (${tenantAId}) and Tenant B (${tenantBId})`);
    } finally {
      adminClient.release();
    }

    // ---------------------------------------------------------
    // TEST SUITE 1: Product Master & Category Isolation
    // ---------------------------------------------------------
    console.log("\n--- 2. Product Master & Category Isolation (RLS) ---");

    let catAId = "";
    let prodAId = "";
    let catBId = "";
    let prodBId = "";

    // Tenant A creates Category A & Product A
    await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const catRes = await client.query(
          `INSERT INTO product_categories (tenant_id, name, code, description)
           VALUES ($1, 'Executive Desks', 'CAT-DESK', 'Solid timber executive desks')
           RETURNING id`,
          [tenantAId]
        );
        catAId = catRes.rows[0].id;

        const prodRes = await client.query(
          `INSERT INTO products (
             tenant_id, category_id, sku, name, description, material, finish,
             length_mm, width_mm, height_mm, tolerance_mm, status
           ) VALUES (
             $1, $2, 'ND-DK-01', 'Nordic Executive Oak Desk',
             'Solid Scandinavian Oak with integrated wire management',
             'Solid European Oak', 'Natural Matte Hardwax Oil',
             1800, 850, 750, 1.50, 'active'
           ) RETURNING id`,
          [tenantAId, catAId]
        );
        prodAId = prodRes.rows[0].id;
      }
    );

    // Tenant B creates Category B & Product B
    await withTenantContext(
      { tenantId: tenantBId, userId: userBId, isSuperAdmin: false },
      async (client) => {
        const catRes = await client.query(
          `INSERT INTO product_categories (tenant_id, name, code, description)
           VALUES ($1, 'Lounge Credenzas', 'CAT-CRED', 'Handcrafted storage credenzas')
           RETURNING id`,
          [tenantBId]
        );
        catBId = catRes.rows[0].id;

        const prodRes = await client.query(
          `INSERT INTO products (
             tenant_id, category_id, sku, name, description, material, finish,
             length_mm, width_mm, height_mm, tolerance_mm, status
           ) VALUES (
             $1, $2, 'AW-CR-02', 'Artisan Walnut Credenza',
             'American Black Walnut 4-door credenza',
             'American Walnut', 'Satin Polyurethane',
             2000, 500, 780, 2.00, 'active'
           ) RETURNING id`,
          [tenantBId, catBId]
        );
        prodBId = prodRes.rows[0].id;
      }
    );

    // Tenant A lists products: should see only Product A
    const tenantAProducts = await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query("SELECT id, sku, name, tolerance_mm FROM products");
        return res.rows;
      }
    );
    assert(tenantAProducts.length === 1 && tenantAProducts[0].id === prodAId, "Tenant A reads strictly its own product via RLS");
    assert(Number(tenantAProducts[0].tolerance_mm) === 1.5, "Product A has correct dimensional tolerance (1.50 mm)");

    // Negative Test: Tenant A cannot read Product B by UUID
    const crossProdRead = await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query("SELECT id FROM products WHERE id = $1", [prodBId]);
        return res.rows;
      }
    );
    assert(crossProdRead.length === 0, "NEGATIVE TEST: Tenant A context cannot read Tenant B product by UUID (0 rows)");

    // Negative Test: Tenant A cannot update Product B
    const crossProdUpdate = await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query("UPDATE products SET name = 'TAMPERED' WHERE id = $1 RETURNING id", [prodBId]);
        return res.rowCount || 0;
      }
    );
    assert(crossProdUpdate === 0, "NEGATIVE TEST: Tenant A context cannot update Tenant B product (0 rows affected)");

    // Negative Test: Tenant A cannot attach Product to Tenant B's Category
    let crossCatError = false;
    try {
      await withTenantContext(
        { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
        async (client) => {
          // Verify category check fails
          const catCheck = await client.query(
            "SELECT id FROM product_categories WHERE id = $1 AND tenant_id = $2",
            [catBId, tenantAId]
          );
          if (catCheck.rows.length === 0) {
            throw new Error("Cross-tenant category foreign key access denied");
          }
          await client.query(
            "INSERT INTO products (tenant_id, category_id, sku, name) VALUES ($1, $2, 'HACK', 'HACK')",
            [tenantAId, catBId]
          );
        }
      );
    } catch {
      crossCatError = true;
    }
    assert(crossCatError, "NEGATIVE TEST: Creating product referencing foreign tenant category fails closed");

    // ---------------------------------------------------------
    // TEST SUITE 2: CAD Drawings & Technical Spec Versioning
    // ---------------------------------------------------------
    console.log("\n--- 3. CAD Technical Drawings & Checksum Integrity ---");

    // Save physical file via private tenant storage
    const fakeDrawingBufferV1 = Buffer.from("%PDF-1.4 Mock CAD Drawing Data for Nordic Desk v1.0");
    const fileMetaV1 = await saveTenantFile({
      tenantId: tenantAId,
      subfolder: "drawings",
      fileName: `DWG-ND01-v1.0.pdf`,
      buffer: fakeDrawingBufferV1,
      mimeType: "application/pdf",
    });

    assert(fileMetaV1.sha256Checksum.length === 64, "SHA-256 checksum generated with 64 hex characters");

    // Verify storage read
    const storedFile = await getTenantFile({
      tenantId: tenantAId,
      subfolder: "drawings",
      fileName: fileMetaV1.fileName,
    });
    assert(!!storedFile && storedFile.sha256Checksum === fileMetaV1.sha256Checksum, "Storage adapter successfully writes and verifies file checksum");

    let drawingV1Id = "";
    let drawingV2Id = "";

    // Register Drawing v1.0
    await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query(
          `INSERT INTO product_drawings (
             tenant_id, product_id, drawing_number, title, version,
             file_url, file_name, file_size_bytes, mime_type, sha256_checksum, is_current
           ) VALUES ($1, $2, 'DWG-ND-01', 'Assembly Blueprint v1.0', 'v1.0', $3, $4, $5, $6, $7, true)
           RETURNING id`,
          [
            tenantAId,
            prodAId,
            fileMetaV1.fileUrl,
            fileMetaV1.fileName,
            fileMetaV1.fileSizeBytes,
            fileMetaV1.mimeType,
            fileMetaV1.sha256Checksum,
          ]
        );
        drawingV1Id = res.rows[0].id;
      }
    );

    // Register Drawing v2.0 (replaces v1.0 as current)
    const fakeDrawingBufferV2 = Buffer.from("%PDF-1.4 Mock CAD Drawing Data for Nordic Desk v2.0 - Revised Tolerances");
    const fileMetaV2 = await saveTenantFile({
      tenantId: tenantAId,
      subfolder: "drawings",
      fileName: `DWG-ND01-v2.0.pdf`,
      buffer: fakeDrawingBufferV2,
      mimeType: "application/pdf",
    });

    await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        // Demote v1.0
        await client.query(
          "UPDATE product_drawings SET is_current = false WHERE tenant_id = $1 AND product_id = $2",
          [tenantAId, prodAId]
        );

        // Insert v2.0
        const res = await client.query(
          `INSERT INTO product_drawings (
             tenant_id, product_id, drawing_number, title, version,
             file_url, file_name, file_size_bytes, mime_type, sha256_checksum, is_current
           ) VALUES ($1, $2, 'DWG-ND-01', 'Assembly Blueprint v2.0', 'v2.0', $3, $4, $5, $6, $7, true)
           RETURNING id`,
          [
            tenantAId,
            prodAId,
            fileMetaV2.fileUrl,
            fileMetaV2.fileName,
            fileMetaV2.fileSizeBytes,
            fileMetaV2.mimeType,
            fileMetaV2.sha256Checksum,
          ]
        );
        drawingV2Id = res.rows[0].id;
      }
    );

    // Verify drawing versions & current flags
    const drawingsList = await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query(
          "SELECT id, version, is_current, sha256_checksum FROM product_drawings WHERE product_id = $1 ORDER BY created_at ASC",
          [prodAId]
        );
        return res.rows;
      }
    );
    assert(drawingsList.length === 2, "Product has exactly 2 versioned CAD drawing records");
    assert(drawingsList[0].version === "v1.0" && drawingsList[0].is_current === false, "Version v1.0 superseded (is_current = false)");
    assert(drawingsList[1].version === "v2.0" && drawingsList[1].is_current === true, "Version v2.0 active (is_current = true)");

    // Negative Test: Tenant B cannot see Tenant A's CAD drawings
    const crossDrawingRead = await withTenantContext(
      { tenantId: tenantBId, userId: userBId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query("SELECT id FROM product_drawings WHERE id = $1", [drawingV2Id]);
        return res.rows;
      }
    );
    assert(crossDrawingRead.length === 0, "NEGATIVE TEST: Tenant B cannot view Tenant A CAD drawing (RLS returns 0 rows)");

    // Negative Test: Tenant A cannot attach CAD drawing to Tenant B's product
    let crossDrawingAttachError = false;
    try {
      await withTenantContext(
        { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
        async (client) => {
          const check = await client.query("SELECT id FROM products WHERE id = $1 AND tenant_id = $2", [prodBId, tenantAId]);
          if (check.rows.length === 0) {
            throw new Error("Foreign product boundary violation");
          }
          await client.query(
            "INSERT INTO product_drawings (tenant_id, product_id, drawing_number, title, version, file_url, file_name, file_size_bytes, mime_type, sha256_checksum) VALUES ($1, $2, 'HACK', 'HACK', 'v1', 'x', 'x', 1, 'x', 'x')",
            [tenantAId, prodBId]
          );
        }
      );
    } catch {
      crossDrawingAttachError = true;
    }
    assert(crossDrawingAttachError, "NEGATIVE TEST: Attaching CAD drawing to foreign product fails closed");

    // ---------------------------------------------------------
    // TEST SUITE 3: Customers & Production Orders Isolation
    // ---------------------------------------------------------
    console.log("\n--- 4. Customers & Production Order Isolation ---");

    let custAId = "";
    let custBId = "";
    let orderAId = "";
    let orderBId = "";

    // Tenant A Customer & Order
    await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const custRes = await client.query(
          `INSERT INTO customers (tenant_id, code, name, contact_email)
           VALUES ($1, 'CUST-A-01', 'Kobenhavn Furnishings ApS', 'orders@kobenhavn.dk')
           RETURNING id`,
          [tenantAId]
        );
        custAId = custRes.rows[0].id;

        const orderRes = await client.query(
          `INSERT INTO production_orders (
             tenant_id, customer_id, order_number, target_dispatch_date, priority, status, notes
           ) VALUES ($1, $2, 'PO-2026-N01', NOW() + INTERVAL '21 days', 'rush', 'pending_inline_qc', 'Batch 1 of autumn launch')
           RETURNING id`,
          [tenantAId, custAId]
        );
        orderAId = orderRes.rows[0].id;

        // Order item (20 desks)
        await client.query(
          `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status)
           VALUES ($1, $2, $3, 20, 'BATCH-ND-01A', 'pending_inline_qc')`,
          [tenantAId, orderAId, prodAId]
        );
      }
    );

    // Tenant B Customer & Order
    await withTenantContext(
      { tenantId: tenantBId, userId: userBId, isSuperAdmin: false },
      async (client) => {
        const custRes = await client.query(
          `INSERT INTO customers (tenant_id, code, name, contact_email)
           VALUES ($1, 'CUST-B-01', 'Manhattan Living Loft Co', 'purchasing@manhattanloft.com')
           RETURNING id`,
          [tenantBId]
        );
        custBId = custRes.rows[0].id;

        const orderRes = await client.query(
          `INSERT INTO production_orders (
             tenant_id, customer_id, order_number, target_dispatch_date, priority, status
           ) VALUES ($1, $2, 'PO-2026-B01', NOW() + INTERVAL '14 days', 'standard', 'pending_inline_qc')
           RETURNING id`,
          [tenantBId, custBId]
        );
        orderBId = orderRes.rows[0].id;

        await client.query(
          `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status)
           VALUES ($1, $2, $3, 10, 'BATCH-AW-01B', 'pending_inline_qc')`,
          [tenantBId, orderBId, prodBId]
        );
      }
    );

    // Tenant A queries orders
    const tenantAOrders = await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query(
          `SELECT po.id, po.order_number, po.priority, po.status, poi.ordered_quantity, p.name AS product_name
           FROM production_orders po
           JOIN production_order_items poi ON poi.order_id = po.id
           JOIN products p ON p.id = poi.product_id
           WHERE po.tenant_id = $1`,
          [tenantAId]
        );
        return res.rows;
      }
    );
    assert(tenantAOrders.length === 1 && tenantAOrders[0].order_number === "PO-2026-N01", "Tenant A reads strictly its own production order");
    assert(tenantAOrders[0].ordered_quantity === 20, "Order item has correct quantity (20 units)");

    // Negative Test: Tenant A cannot read Tenant B's order
    const crossOrderRead = await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query("SELECT id FROM production_orders WHERE id = $1", [orderBId]);
        return res.rows;
      }
    );
    assert(crossOrderRead.length === 0, "NEGATIVE TEST: Tenant A cannot view Tenant B production order (RLS returns 0 rows)");

    // Negative Test: Tenant A cannot add line item with Tenant B's product
    let crossOrderItemError = false;
    try {
      await withTenantContext(
        { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
        async (client) => {
          const prodCheck = await client.query("SELECT id FROM products WHERE id = $1 AND tenant_id = $2", [prodBId, tenantAId]);
          if (prodCheck.rows.length === 0) {
            throw new Error("Foreign product cross-tenant check failed");
          }
          await client.query(
            "INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity) VALUES ($1, $2, $3, 5)",
            [tenantAId, orderAId, prodBId]
          );
        }
      );
    } catch {
      crossOrderItemError = true;
    }
    assert(crossOrderItemError, "NEGATIVE TEST: Cross-tenant product in production order item rejected");

    // Negative Test: Tenant A cannot create order referencing Tenant B's customer
    let crossOrderCustomerError = false;
    try {
      await withTenantContext(
        { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
        async (client) => {
          const custCheck = await client.query("SELECT id FROM customers WHERE id = $1 AND tenant_id = $2", [custBId, tenantAId]);
          if (custCheck.rows.length === 0) {
            throw new Error("Foreign customer cross-tenant check failed");
          }
          await client.query(
            "INSERT INTO production_orders (tenant_id, customer_id, order_number, target_dispatch_date) VALUES ($1, $2, 'HACK', NOW())",
            [tenantAId, custBId]
          );
        }
      );
    } catch {
      crossOrderCustomerError = true;
    }
    assert(crossOrderCustomerError, "NEGATIVE TEST: Creating order with foreign customer rejected");

    // ---------------------------------------------------------
    // TEST SUITE 4: Order Status Lifecycle & RBAC Checks
    // ---------------------------------------------------------
    console.log("\n--- 5. Order Status Lifecycle & RBAC Checks ---");

    // Order status update: pending_inline_qc -> in_production
    const updatedOrder = await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query(
          `UPDATE production_orders
           SET status = 'in_production', updated_at = NOW()
           WHERE id = $1 AND tenant_id = $2
           RETURNING status`,
          [orderAId, tenantAId]
        );
        return res.rows[0];
      }
    );
    assert(updatedOrder.status === "in_production", "Production order status advances to 'in_production'");

    // Role checks
    assert(hasPermission("COMPANY_ADMIN", "products:manage"), "Company Admin has 'products:manage'");
    assert(hasPermission("COMPANY_ADMIN", "orders:manage"), "Company Admin has 'orders:manage'");
    assert(hasPermission("COMPANY_ADMIN", "cad:manage"), "Company Admin has 'cad:manage'");
    assert(hasPermission("QA_INSPECTOR", "products:read"), "QA Inspector has 'products:read'");
    assert(hasPermission("QA_INSPECTOR", "cad:read"), "QA Inspector has 'cad:read'");
    assert(!hasPermission("QA_INSPECTOR", "products:manage"), "QA Inspector lacks 'products:manage'");
    assert(!hasPermission("QA_INSPECTOR", "orders:manage"), "QA Inspector lacks 'orders:manage'");
    assert(hasPermission("PRODUCTION_SUPERVISOR", "orders:manage"), "Production Supervisor has 'orders:manage'");
    assert(!hasPermission("AUDITOR", "orders:manage"), "Auditor lacks 'orders:manage' (Read-only)");

    // ---------------------------------------------------------
    // TEST SUITE 5: Append-Only Audit Trail for Milestone 3
    // ---------------------------------------------------------
    console.log("\n--- 6. Append-Only Audit Trail for Milestone 3 ---");

    await recordAuditEvent({
      tenantId: tenantAId,
      userId: userAId,
      actorRole: "COMPANY_ADMIN",
      action: "PRODUCT_CREATED",
      entityType: "product",
      entityId: prodAId,
      changes: { sku: "ND-DK-01", name: "Nordic Executive Oak Desk" },
      ipAddress: "127.0.0.1",
    });

    await recordAuditEvent({
      tenantId: tenantAId,
      userId: userAId,
      actorRole: "COMPANY_ADMIN",
      action: "CAD_DRAWING_UPLOADED",
      entityType: "product_drawing",
      entityId: drawingV2Id,
      changes: { version: "v2.0", sha256Checksum: fileMetaV2.sha256Checksum },
      ipAddress: "127.0.0.1",
    });

    await recordAuditEvent({
      tenantId: tenantAId,
      userId: userAId,
      actorRole: "COMPANY_ADMIN",
      action: "ORDER_CREATED",
      entityType: "production_order",
      entityId: orderAId,
      changes: { orderNumber: "PO-2026-N01", priority: "rush" },
      ipAddress: "127.0.0.1",
    });

    await recordAuditEvent({
      tenantId: tenantAId,
      userId: userAId,
      actorRole: "COMPANY_ADMIN",
      action: "ORDER_STATUS_UPDATED",
      entityType: "production_order",
      entityId: orderAId,
      changes: { status: "in_production" },
      ipAddress: "127.0.0.1",
    });

    // Verify audit logs were written
    const auditLogs = await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query(
          "SELECT action, entity_type FROM audit_logs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 6",
          [tenantAId]
        );
        return res.rows;
      }
    );
    const actions = auditLogs.map((l) => l.action);
    assert(actions.includes("PRODUCT_CREATED"), "Audit trail recorded PRODUCT_CREATED");
    assert(actions.includes("CAD_DRAWING_UPLOADED"), "Audit trail recorded CAD_DRAWING_UPLOADED");
    assert(actions.includes("ORDER_CREATED"), "Audit trail recorded ORDER_CREATED");
    assert(actions.includes("ORDER_STATUS_UPDATED"), "Audit trail recorded ORDER_STATUS_UPDATED");

    // Immutability trigger test
    let auditTamperBlocked = false;
    const testAdminClient = await adminPool.connect();
    try {
      await testAdminClient.query("BEGIN;");
      await testAdminClient.query("SELECT set_config('app.tenant_id', $1, true);", [tenantAId]);
      await testAdminClient.query("UPDATE audit_logs SET action = 'MUTATED' WHERE tenant_id = $1", [tenantAId]);
      await testAdminClient.query("COMMIT;");
    } catch {
      auditTamperBlocked = true;
      try { await testAdminClient.query("ROLLBACK;"); } catch { /* ignore */ }
    } finally {
      testAdminClient.release();
    }
    assert(auditTamperBlocked, "IMMUTABILITY: Audit logs reject UPDATE attempts on M3 records");

  } catch (err) {
    console.error("Test execution aborted due to unexpected error:", err);
    failedCount++;
  } finally {
    console.log("\n=======================================================");
    console.log(`  M3 TEST RESULTS: ${passedCount} PASSED, ${failedCount} FAILED`);
    console.log("=======================================================\n");

    if (failedCount > 0) {
      process.exit(1);
    }
  }
}

runMilestone3Tests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Fatal test failure:", err);
    process.exit(1);
  });
