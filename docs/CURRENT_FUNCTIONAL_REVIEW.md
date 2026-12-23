# Functional review

## Scope

Reviewed the original PRD, addendum v1.2, TRD, implementation plan, security documents, bug tracker and current routes/screens. Older traceability reports describe earlier checkpoints; their statuses are not proof of current behavior. Automated tests exercise API and database paths, not every browser interaction or real factory device.

## Findings and changes

- QC photo and test configurations now snapshot at inspection creation. The inspection's camera, test entry, evidence upload and submission use that snapshot even after template or product instructions change. Tests include changing a template and product override while an inspection is open. Older inspections without a snapshot continue to use the current configuration; their original historical configuration cannot be reconstructed automatically.
- Manufacturing QC checkpoints now provide a direct action for the next available check or hardware register. Assignment and independent approval rules still apply.
- The additive schema change is included in `db:migrate:features` and fresh database setup. Run it against the target environment using its admin connection before deploying this version. Back up and follow the deployment guide first.

## Review by area

| Area | Current evidence / remaining work |
| --- | --- |
| Accounts, roles and tenants | Auth, MFA, company and user routes exist; security and tenant isolation suites cover representative cases. Verify real enrollment and recovery on the deployed identity setup. |
| Master data and CAD | Product, category, order and drawing routes exist; DXF review and drawing version screens exist. Confirm drawing interpretation and dimensions against approved drawings; automatic ISO 1101 certification is not established. |
| Manufacturing | Routing, supplier, hardware and checkpoints are available under Manufacturing QC. Verify actual factory routing, independent assembly review and packing with assigned employees. |
| Inline, midline and final | API suites cover sampling, evidence, approval and dispatch gates. Test with real order quantities and phone cameras. Product-specific checklist selection needs further work: inspection creation still generates baseline checklist items. |
| Rework, rejection and dispatch | API suites cover reinspection, clearance limits and concurrent shipment protection. Confirm the operational handoff on actual orders. |
| Complaints and CAPA | Ticket, evidence, notifications, actions, pattern review and closure routes/screens exist. Verify employee and QA roles on a deployed environment. |
| Analytics and exports | Dashboard, reporting, quality scans and export routes exist. Reconcile live figures with a known factory dataset. |
| WhatsApp and storage | Integration and storage adapters exist. Live provider approval, credentials and private bucket verification remain external deployment tasks. Mock storage tests do not prove live cloud access. |
| Release and mobile | Build and automated checks cover code paths. Real phone camera, touch layout and full deployed role walkthrough remain manual acceptance tasks. |

## Verification

- Full `npm test` passed against a temporary isolated PostgreSQL instance, including the new configuration preservation check.
- `npx tsc --noEmit` and `npm run build` passed.
- `npm run lint` passed with existing image and hook dependency warnings and the Next.js lint deprecation notice.
- Live cloud storage, WhatsApp, Vercel deployment and physical phone checks were not verified in this run.

## Priority follow-up

1. Checklist rows currently start with a pass result. Establish explicit per-check verification and server-side submission gating so untouched checks cannot be mistaken for completed checks. This needs coordinated changes across the legacy and current inspection screens and acceptance tests.
2. Connect approved product/category checklist configuration to inspection creation. Do not invent engineering limits or photo rules; have QA approve them.
3. Perform live provider, storage, restore and deployment checks in a staging environment. Confirm scheduled jobs actually run and alert on failure.
