# Functional review

## Scope

Reviewed the original PRD, addendum v1.2, TRD, implementation plan, security documents, bug tracker and current routes/screens. Older traceability reports describe earlier checkpoints; their statuses are not proof of current behavior. Automated tests exercise API and database paths, not every browser interaction or real factory device.

## Findings and changes

- QC photo and test configurations now snapshot at inspection creation. The inspection's camera, test entry, evidence upload and submission use that snapshot even after template or product instructions change. Tests include changing a template and product override while an inspection is open. Older inspections without a snapshot continue to use the current configuration; their original historical configuration cannot be reconstructed automatically.
- Manufacturing QC checkpoints provide a direct action for the next available check or hardware register. Assignment and independent approval rules still apply.
- Inspections submitted after migration require explicit checklist review and measurements. Failed pieces need notes and must be included in rework or rejected quantities. Existing in-progress inspections also need review before submission.
- Photo & test setup links to the product checklist editor. QA can publish category baselines or product overrides, copy prior versions, and edit suggested furniture checks against approved references.
- My work & traceability links assignments, approvals, rework and CAPA actions to their workflows. It also provides order and batch traces, SKU defect and repair history, supplier scorecards, final first pass yield, and a quality cost register.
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

## Using the new screens

1. In Photo & test setup, open Manage product checklists. Select a category, stage and optional product; publish a version with its approved reference. Suggested checks are editable drafts, not approved engineering limits.
2. Open an inspection and review each piece. Select results and enter measurements, or confirm the displayed results for the piece after checking them. Submit only after all checks are reviewed.
3. Open My work & traceability for assigned work. Search an order or batch for its checkpoints, inspections, rework and shipments, or search a SKU for previous repairs.
4. Authorized reporting users can open Supplier quality and Quality metrics. Record rework or scrap costs with a currency and reference. Costs are grouped by currency without conversion.

## Deployment

Run the additive feature migration with the target environment's admin connection before deploying: `npm run db:migrate:features`. Back up first. Fresh setup includes the same schema. Existing inspections are not retroactively marked reviewed.

## Remaining acceptance work

Verify real phone camera and touch workflows with factory staff, approved category specifications, supplier records, live cloud storage and WhatsApp in staging. Confirm scheduled jobs and the deployed environment. Automated checks cannot establish physical device usability.
