// Apply only after checking the caller's QC read permission.
export function assignedInspectionScope(role: string, userParam: number, alias = "qi") {
  if (role === "PRODUCTION_SUPERVISOR") {
    return `EXISTS (SELECT 1 FROM user_floor_assignments ufa
      WHERE ufa.tenant_id = ${alias}.tenant_id AND ufa.floor_id = ${alias}.floor_id
        AND ufa.user_id = $${userParam})`;
  }
  return `${alias}.inspector_id = $${userParam}`;
}
