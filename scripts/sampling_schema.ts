/**
 * Lets one approved Final QC sample clear its whole lot. Only the function behind the existing dispatch trigger changes:
 * no table, column or stored row is touched, and inspections without a sample plan keep the old rule exactly.
 * For a sample, the database counts the bad pieces itself and refuses a lot that is over its limits.
 */
const HEAD = `CREATE OR REPLACE FUNCTION enforce_final_qc_dispatch_eligibility()
RETURNS TRIGGER AS $$
DECLARE
  v_stage VARCHAR(30); v_status VARCHAR(50); v_accepted INT; v_insp_tenant UUID;`;
const SHARED = `
  IF NOT FOUND THEN RAISE EXCEPTION 'Associated inspection not found.'; END IF;
  IF v_insp_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'Cross-tenant violation: Clearance tenant (%) does not match Inspection tenant (%).', NEW.tenant_id, v_insp_tenant;
  END IF;
  IF v_stage <> 'final' THEN RAISE EXCEPTION 'Dispatch clearance requires Final QC stage inspection. Stage provided: %', v_stage; END IF;
  IF v_status <> 'approved' THEN RAISE EXCEPTION 'Dispatch clearance requires approved inspection status. Status provided: %', v_status; END IF;`;
const PIECE_RULE = `
  IF NEW.cleared_quantity > v_accepted THEN
    RAISE EXCEPTION 'Cleared quantity (%) cannot exceed inspection accepted quantity (%).', NEW.cleared_quantity, v_accepted;
  END IF;`;

export const SAMPLING_DDL = `${HEAD}
  v_plan JSONB; v_bad INT; v_critical INT; v_major INT; v_minor INT;
BEGIN
  SELECT stage, status, accepted_quantity, tenant_id, quality_requirements->'acceptance', rework_quantity + rejected_quantity
  INTO v_stage, v_status, v_accepted, v_insp_tenant, v_plan, v_bad
  FROM qc_inspections WHERE id = NEW.inspection_id;
${SHARED}
  IF v_plan IS NULL OR jsonb_typeof(v_plan) <> 'object' THEN${PIECE_RULE}
    RETURN NEW;
  END IF;

  SELECT count(*) FILTER (WHERE worst = 3), count(*) FILTER (WHERE worst = 2), count(*) FILTER (WHERE worst = 1)
  INTO v_critical, v_major, v_minor
  FROM (SELECT piece_number, max(rank) worst FROM (
      SELECT piece_number, CASE severity WHEN 'critical' THEN 3 WHEN 'major' THEN 2 ELSE 1 END rank FROM qc_defects WHERE inspection_id = NEW.inspection_id
      UNION ALL
      SELECT i.piece_number, 2 FROM qc_inspection_items i WHERE i.inspection_id = NEW.inspection_id AND i.result = 'fail'
        AND NOT EXISTS (SELECT 1 FROM qc_defects d WHERE d.inspection_id = i.inspection_id AND d.piece_number = i.piece_number)
    ) marks GROUP BY piece_number) pieces;
  IF v_critical > 0 OR v_major > (v_plan->'limits'->>'major')::int OR v_minor > (v_plan->'limits'->>'minor')::int THEN
    RAISE EXCEPTION 'The sample failed its limits (critical %, major %, minor %), so the lot cannot be cleared.', v_critical, v_major, v_minor;
  END IF;
  IF NEW.cleared_quantity > (v_plan->>'lotSize')::int - v_bad THEN
    RAISE EXCEPTION 'Cleared quantity (%) cannot exceed the sampled lot (%) less its bad pieces (%).', NEW.cleared_quantity, v_plan->>'lotSize', v_bad;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;`;

/** Puts the original rule back. */
export const UNDO_SAMPLING_DDL = `${HEAD}
BEGIN
  SELECT stage, status, accepted_quantity, tenant_id INTO v_stage, v_status, v_accepted, v_insp_tenant FROM qc_inspections WHERE id = NEW.inspection_id;
${SHARED}${PIECE_RULE}
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;`;
