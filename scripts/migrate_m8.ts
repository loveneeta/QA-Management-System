import { adminPool } from "../src/db";

export async function runM8Migration() {
  console.log("Running Milestone 8 Migration: Final QC & Dispatch Clearance Gates...");
  const client = await adminPool.connect();

  try {
    await client.query("BEGIN;");

    // 1. Alter production_order_items for dispatch tracking
    await client.query(`
      ALTER TABLE production_order_items
      ADD COLUMN IF NOT EXISTS final_qc_cleared_quantity INTEGER NOT NULL DEFAULT 0 CHECK (final_qc_cleared_quantity >= 0),
      ADD COLUMN IF NOT EXISTS dispatched_quantity INTEGER NOT NULL DEFAULT 0 CHECK (dispatched_quantity >= 0);
    `);

    // 2. Create qc_dispatch_clearances table
    await client.query(`
      CREATE TABLE IF NOT EXISTS qc_dispatch_clearances (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
        clearance_number VARCHAR(50) NOT NULL,
        inspection_id UUID NOT NULL REFERENCES qc_inspections(id) ON DELETE RESTRICT,
        order_id UUID NOT NULL REFERENCES production_orders(id) ON DELETE RESTRICT,
        order_item_id UUID NOT NULL REFERENCES production_order_items(id) ON DELETE RESTRICT,
        product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        approved_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        cleared_quantity INTEGER NOT NULL CHECK (cleared_quantity > 0),
        dispatched_quantity INTEGER NOT NULL DEFAULT 0 CHECK (dispatched_quantity >= 0 AND dispatched_quantity <= cleared_quantity),
        status VARCHAR(50) NOT NULL DEFAULT 'eligible' CHECK (
          status IN ('eligible', 'partially_dispatched', 'dispatched', 'revoked')
        ),
        packaging_verified BOOLEAN NOT NULL DEFAULT FALSE,
        labeling_verified BOOLEAN NOT NULL DEFAULT FALSE,
        customer_requirements_verified BOOLEAN NOT NULL DEFAULT FALSE,
        notes TEXT,
        cleared_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'uq_tenant_clearance_number'
        ) THEN
          ALTER TABLE qc_dispatch_clearances
          ADD CONSTRAINT uq_tenant_clearance_number
          UNIQUE (tenant_id, clearance_number);
        END IF;
      END $$;
    `);

    // 3. Create qc_dispatch_shipments table
    await client.query(`
      CREATE TABLE IF NOT EXISTS qc_dispatch_shipments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
        clearance_id UUID NOT NULL REFERENCES qc_dispatch_clearances(id) ON DELETE CASCADE,
        shipment_number VARCHAR(50) NOT NULL,
        waybill_or_tracking VARCHAR(100),
        carrier_name VARCHAR(100),
        quantity_shipped INTEGER NOT NULL CHECK (quantity_shipped > 0),
        destination_address TEXT,
        dispatched_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        dispatched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'uq_tenant_shipment_number'
        ) THEN
          ALTER TABLE qc_dispatch_shipments
          ADD CONSTRAINT uq_tenant_shipment_number
          UNIQUE (tenant_id, shipment_number);
        END IF;
      END $$;
    `);

    // 4. Trigger: Enforce Final QC Dispatch Eligibility Gate
    await client.query(`
      CREATE OR REPLACE FUNCTION enforce_final_qc_dispatch_eligibility()
      RETURNS TRIGGER AS $$
      DECLARE
        v_stage VARCHAR(30);
        v_status VARCHAR(50);
        v_accepted INT;
        v_insp_tenant UUID;
      BEGIN
        -- Query inspection details
        SELECT stage, status, accepted_quantity, tenant_id
        INTO v_stage, v_status, v_accepted, v_insp_tenant
        FROM qc_inspections
        WHERE id = NEW.inspection_id;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'Associated inspection not found.';
        END IF;

        IF v_insp_tenant <> NEW.tenant_id THEN
          RAISE EXCEPTION 'Tenant mismatch on dispatch clearance.';
        END IF;

        -- Strictly enforce: Only stage = 'final' and status = 'approved' can receive dispatch clearance (PRD 8.4)
        IF v_stage <> 'final' THEN
          RAISE EXCEPTION 'Dispatch clearance can only be issued for Final QC inspections (stage is %)', v_stage;
        END IF;

        IF v_status <> 'approved' THEN
          RAISE EXCEPTION 'Dispatch clearance requires an approved Final QC inspection (current status: %)', v_status;
        END IF;

        IF NEW.cleared_quantity > v_accepted THEN
          RAISE EXCEPTION 'Cleared quantity (%) cannot exceed Final QC accepted quantity (%)', NEW.cleared_quantity, v_accepted;
        END IF;

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_enforce_final_qc_dispatch_eligibility ON qc_dispatch_clearances;
      CREATE TRIGGER trg_enforce_final_qc_dispatch_eligibility
      BEFORE INSERT ON qc_dispatch_clearances
      FOR EACH ROW
      EXECUTE FUNCTION enforce_final_qc_dispatch_eligibility();
    `);

    // 5. Trigger: Validate Shipment Quantity & Prevent Double Counting
    await client.query(`
      CREATE OR REPLACE FUNCTION validate_dispatch_shipment_quantity()
      RETURNS TRIGGER AS $$
      DECLARE
        v_cleared_qty INT;
        v_already_shipped INT;
        v_new_total INT;
        v_clearance_tenant UUID;
        v_order_item_id UUID;
        v_order_id UUID;
      BEGIN
        -- Lock clearance row for update
        SELECT cleared_quantity, tenant_id, order_item_id, order_id
        INTO v_cleared_qty, v_clearance_tenant, v_order_item_id, v_order_id
        FROM qc_dispatch_clearances
        WHERE id = NEW.clearance_id
        FOR UPDATE;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'Dispatch clearance not found.';
        END IF;

        IF v_clearance_tenant <> NEW.tenant_id THEN
          RAISE EXCEPTION 'Tenant mismatch on dispatch shipment.';
        END IF;

        -- Compute already shipped quantity for this clearance
        SELECT COALESCE(SUM(quantity_shipped), 0)::INT
        INTO v_already_shipped
        FROM qc_dispatch_shipments
        WHERE clearance_id = NEW.clearance_id;

        v_new_total := v_already_shipped + NEW.quantity_shipped;

        IF v_new_total > v_cleared_qty THEN
          RAISE EXCEPTION 'Quantity Invariant Violation: Total shipped (%) would exceed cleared eligible quantity (%). Remaining: %',
            v_new_total, v_cleared_qty, (v_cleared_qty - v_already_shipped);
        END IF;

        -- Update qc_dispatch_clearances dispatched_quantity and status
        UPDATE qc_dispatch_clearances
        SET dispatched_quantity = v_new_total,
            status = CASE WHEN v_new_total = v_cleared_qty THEN 'dispatched' ELSE 'partially_dispatched' END,
            updated_at = NOW()
        WHERE id = NEW.clearance_id;

        -- Update production_order_items dispatched_quantity
        UPDATE production_order_items
        SET dispatched_quantity = dispatched_quantity + NEW.quantity_shipped
        WHERE id = v_order_item_id AND tenant_id = NEW.tenant_id;

        -- Check if all items in the production order have been dispatched
        PERFORM 1 FROM production_orders WHERE id = v_order_id AND tenant_id = NEW.tenant_id;
        IF NOT EXISTS (
          SELECT 1 FROM production_order_items
          WHERE order_id = v_order_id AND tenant_id = NEW.tenant_id AND dispatched_quantity < ordered_quantity
        ) THEN
          UPDATE production_orders
          SET status = 'completed', updated_at = NOW()
          WHERE id = v_order_id AND tenant_id = NEW.tenant_id;
        ELSE
          UPDATE production_orders
          SET status = 'partially_dispatched', updated_at = NOW()
          WHERE id = v_order_id AND tenant_id = NEW.tenant_id;
        END IF;

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_validate_dispatch_shipment_quantity ON qc_dispatch_shipments;
      CREATE TRIGGER trg_validate_dispatch_shipment_quantity
      BEFORE INSERT ON qc_dispatch_shipments
      FOR EACH ROW
      EXECUTE FUNCTION validate_dispatch_shipment_quantity();
    `);

    // 6. Enable and FORCE Row-Level Security (RLS)
    const tables = ["qc_dispatch_clearances", "qc_dispatch_shipments"];
    for (const table of tables) {
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;`);

      await client.query(`
        DROP POLICY IF EXISTS tenant_isolation_${table} ON ${table};
        CREATE POLICY tenant_isolation_${table} ON ${table}
        FOR ALL
        USING (
          tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          OR current_setting('app.is_super_admin', true) = 'true'
        )
        WITH CHECK (
          tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          OR current_setting('app.is_super_admin', true) = 'true'
        );
      `);
    }

    // 7. Grant least-privilege permissions to qa_app_user
    await client.query(`
      GRANT SELECT, INSERT, UPDATE, DELETE ON qc_dispatch_clearances TO qa_app_user;
      GRANT SELECT, INSERT, UPDATE, DELETE ON qc_dispatch_shipments TO qa_app_user;
    `);

    await client.query("COMMIT;");
    console.log("Milestone 8 Migration successfully completed.");
  } catch (error) {
    await client.query("ROLLBACK;");
    console.error("M8 Migration failed:", error);
    throw error;
  } finally {
    client.release();
  }
}

runM8Migration()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
