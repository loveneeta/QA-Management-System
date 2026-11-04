# PostgreSQL RLS & Role Matrix

**Status:** Proposed baseline. Final roles, scopes, and segregation-of-duties rules require approval.

## Tenant rule
A user may access a company-owned record only when authenticated, actively affiliated with that record's tenant, permitted by role, and within any assigned floor/department/workflow scope. The server derives tenant context from verified identity and membership; never trust a client-supplied `tenant_id`.

## Proposed roles
| Role | Scope | Typical permissions |
|---|---|---|
| Platform Super Admin | Platform operations | Manage platform/tenant configuration; no routine QC evidence access |
| Company Admin | Own tenant | Manage tenant users, memberships, settings, master data |
| QA Manager | Own tenant; optionally all floors | Manage QC templates, review inspections, analytics, CAPA |
| QA Inspector | Assigned tenant/floors/lines | Perform assigned inspections, tests, evidence capture; recommend rework/rejection |
| Production Supervisor | Assigned floor/department | View relevant orders/QC outcomes; respond to assigned defects/actions |
| Employee Reporter | Own tenant | Submit complaints; view own report status; no unrelated complaint access by default |
| Auditor / Read Only | Explicit tenant scope | Read approved records and audit trail; no mutation |
| Integration Service | Explicit tenant and endpoint scope | Only integration-specific operations |

## Baseline permission matrix
`C` create, `R` read, `U` update, `A` approve/manage, `—` no access. Delete is prohibited for audit-relevant records except controlled retention processes.

| Resource | Company Admin | QA Manager | QA Inspector | Production Supervisor | Employee Reporter | Auditor |
|---|---|---|---|---|---|---|
| Company/users | A | — | — | — | — | Limited R |
| Products/orders | R/U | R | Assigned R | Assigned R | Minimal lookup | R |
| QC templates | R/U | C/R/U/A | R | — | — | R |
| Inspections/results | R | C/R/U/A | C/R/U assigned | Assigned R | — | R |
| QC evidence | Authorized R | R | C/R assigned | Assigned R | C on own complaint | Authorized R |
| Rework/rejection | R | A/U | Recommend/U assigned | Assigned U | — | R |
| Complaints | Tenant policy R | R/U/A | Assigned R | Assigned R/U | C; own R | R |
| CAPA | R | C/R/U/A | Assigned R/contribute | Assigned U | — | R |
| Audit logs | Limited R | QA-scope R | Relevant own R | Relevant own R | Own complaint events | R |

Enforce field-level and workflow permissions too. For example, an inspector may submit results but may not approve their own final release if segregation of duties is required.

## Floor/department scope
- Maintain tenant-owned `factory_floors` and `factory_departments`.
- Maintain explicit user-to-floor and user-to-department assignments.
- Do not infer scope from free-text or client-supplied values.
- All active employees may be allowed to submit complaints, but complaint visibility must be role/assignment scoped.
- Factory-wide analytics are limited to approved roles and should minimise reporter-identifying data.

## Database safeguards
- Add `tenant_id` to tenant-owned tables and tenant-aware unique constraints.
- Use composite foreign keys such as `(tenant_id, product_id)` to prevent cross-tenant references.
- Index tenant IDs, membership lookups, common tenant-scoped filters, and foreign keys.
- Prevent changes to ownership/tenant fields after insert.
- UUIDs do not replace authorization.
- Background workers and integrations must establish explicit tenant context.

## Illustrative RLS pattern
Adapt to the real schema. This is not a complete migration.

```sql
ALTER TABLE qc_complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE qc_complaints FORCE ROW LEVEL SECURITY;

CREATE POLICY complaint_tenant_select
ON qc_complaints FOR SELECT
USING (
  tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  AND EXISTS (
    SELECT 1 FROM tenant_memberships m
    WHERE m.tenant_id = qc_complaints.tenant_id
      AND m.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND m.status = 'active'
  )
);

CREATE POLICY complaint_tenant_insert
ON qc_complaints FOR INSERT
WITH CHECK (
  tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  AND reporter_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
  AND EXISTS (
    SELECT 1 FROM tenant_memberships m
    WHERE m.tenant_id = qc_complaints.tenant_id
      AND m.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND m.status = 'active'
  )
);
```

Trusted server code sets context inside each transaction:

```sql
BEGIN;
SELECT set_config('app.tenant_id', :verified_tenant_uuid, true);
SELECT set_config('app.user_id', :verified_user_uuid, true);
-- authorized statements
COMMIT;
```

The values must come from verified server-side identity and membership. The `true` argument makes settings transaction-local. Every request must use a transaction. For UPDATE, define both `USING` and `WITH CHECK`; restrict writable columns. Do not use broad `USING (true)` policies.

## Tables to review for RLS
Tenants/memberships/users; products/customers/orders/order lines/drawings; QC templates/configurations/results/inspections; evidence metadata; rework/rejection; complaints/events; defect patterns/CAPA/verifications; floors/departments; audit events; integration message records.

Object storage needs its own authorization: authorize the linked evidence record before issuing a signed URL.

## Platform/support access
Platform admins do not automatically bypass tenant RLS. Break-glass access requires a ticket/reason, time-limited approval, MFA, least privilege, and immutable logs of tenant, actor, records accessed, reason, approver, start/end, and outcome.

## Mandatory tests
- [ ] Tenant A cannot read, create, update, or delete Tenant B records by guessed UUID or altered filters.
- [ ] Tenant ID/ownership cannot be changed after creation.
- [ ] Joins, search, counts, exports, reports, and nested resources do not leak other tenants.
- [ ] Removing membership immediately removes access.
- [ ] Floor-restricted users cannot access other floors' restricted data.
- [ ] Employee Reporter cannot read unrelated complaints by default.
- [ ] Connection-pool reuse cannot leak tenant context.
- [ ] Tests run as the real application DB role, not a superuser/table owner.
- [ ] Background jobs and integrations cannot cross tenant boundaries.
