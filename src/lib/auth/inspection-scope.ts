// Apply only after checking the caller's QC read permission.
export function assignedInspectionScope(role: string, userParam: number, alias = "qi") {
  if (role === "PRODUCTION_SUPERVISOR") {
    return `EXISTS (SELECT 1 FROM user_floor_assignments ufa
      WHERE ufa.tenant_id = ${alias}.tenant_id AND ufa.floor_id = ${alias}.floor_id
        AND ufa.user_id = $${userParam})`;
  }
  return `${alias}.inspector_id = $${userParam}`;
}

/** Statuses in which the person doing a repair may photograph the result: from starting it until reinspection begins. */
export const REPAIR_PHOTO_STATUSES = ["in_progress", "completed"];

/** The person assigned to a repair may see the inspection's photo guide. `alias` is the inspection. */
export const repairOwnerScope = (userParam: number, alias = "qi") =>
  `EXISTS (SELECT 1 FROM rework_orders r WHERE r.tenant_id = ${alias}.tenant_id AND r.original_inspection_id = ${alias}.id AND r.assigned_to_user_id = $${userParam})`;

/** ...and only the photos of that repair: the ones attached to it, and those of the defect or piece being repaired. */
export const repairPhotoScope = (userParam: number, alias = "e") =>
  `EXISTS (SELECT 1 FROM rework_orders r WHERE r.tenant_id = ${alias}.tenant_id AND r.assigned_to_user_id = $${userParam} AND (r.id = ${alias}.rework_order_id
    OR (r.original_inspection_id = ${alias}.inspection_id AND (r.defect_id = ${alias}.defect_id OR (${alias}.defect_id IS NULL AND r.piece_number = ${alias}.piece_number)))))`;
