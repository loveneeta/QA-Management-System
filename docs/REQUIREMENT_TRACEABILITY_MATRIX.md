# Requirement Traceability Matrix

Last updated: 2026-12-26. This replaces the version of 21 December, whose statuses were out of date.
Sources: `01_Original_PRD_v1.0_source.txt`, `02_PRD_Addendum_v1.2.docx`, `03_TRD_v1.0.md`, `05_Implementation_Plan_v1.1.docx`.

- **Done**: built, and covered by the automated test named in the last column.
- **Built**: present in the app, without an automated test of its own.
- **Needs you**: cannot be finished in software alone.

Any other database, such as an online one, needs `npm run db:migrate:operations`, `db:migrate:quality-system` and `db:migrate:scope` first.

## PRD v1.0, Phase 1

| Module | Status | Tests |
| --- | --- | --- |
| Company management: profile, logo, stamp text, storage limit, adding and switching off companies | Done | M2, M30 |
| Users, roles and permissions, including Management / Viewer (Auditor) | Done | M2, M23, M28 |
| Production Staff role: own repairs only | Done | M30 |
| Product master, categories, pictures, sizes, polishing sequence | Done | M3, M28 |
| Construction details on a product | Done | M30 |
| Customer master | Done | M3 |
| Orders: several products, batches and lots, hold, cancel, close short | Done | M3, M25, M27 |
| Sales order number and production start date | Done | M30 |
| CAD drawings: versions, DXF, PDF and images, layers, defect pins | Done | M3, M18 |
| Marking good areas on a drawing | Done | M30 |
| Inline QC: first five pieces, production held until passed | Done | M4, M20 |
| Midline QC: sampling rules, reason for manual samples | Done | M7, M20 |
| Final QC: quantities, clearance, dispatch | Done | M8, M27 |
| Assigning an inspection to an inspector, and asking for one | Done | M30 |
| Rework: photos before and after, reinspection, history | Done | M6, M23 |
| Rejection and disposition, with a notice to the QA manager | Done | M6, M30 |
| Camera evidence: live camera, stamp with logo, stage, inspector and photo number, original kept, SHA-256 | Done | M5, M16, M30 |
| Notifications in the app, including overdue repairs and inline clearance | Done | M27, M30 |
| Email notifications | Needs you: mail account | M28 |
| Dashboard and reports: first pass yield, rates, average inspection and repair time, all filters, PDF, Excel, CSV | Done | M9, M21, M30 |
| Audit log that cannot be changed | Done | M1, M10 |

## PRD Addendum v1.2

| Capability | Status | Tests |
| --- | --- | --- |
| Guided photo frames and required photos | Done. The photo list per category needs you | M13 |
| Product tests with versions | Done. The limits need you | M13 |
| Repeat defects by product, floor and department | Built | No test of its own |
| CAPA with suspected and confirmed cause, and verification | Done | M19, M21, M28 |
| Complaint portal with photos and QR entry | Done | M24 |
| WhatsApp complaints | Built; never tried with a real account. Needs you | No test of its own |
| Performance: paging, image sizes, background jobs, indexes, tracing | Done. Slow phone and network trials need you | M25, M29 |

## Phase 2 and later additions, built at the owner's request

Raw material, component and white goods QC, supplier routes and ratings, lot sampling, daily production, measuring tools, buyer inspections, cartons, delivery papers, lot labels, ISO 9001 records.

## Out of scope unless approved

Inventory, purchasing, accounting, other ERP functions, AI defect detection, supplier login, offline inspections. DWG files are listed in the PRD as future support.

## Differences from the documents

- Photos are shown through the signed-in session and every original viewed is logged. Short-lived signed links are not used.
- "Production Manager" is the Production Supervisor role in the app.
- M14 and M15 fail on this computer because their sample records are missing.
- How long photos and records are kept still has to be decided by the company.
