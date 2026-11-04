# QA MANAGEMENT SYSTEM
## Technical Requirements Document (TRD)
**Version:** 1.0  
**Status:** Development baseline — technical stack selections marked TBD require approval  
**Related documents:** PRD v1.0; PRD Addendum v1.2; Design Style Guide v1.1; Implementation Plan v1.1; Security Documentation Pack v2

---

## 1. Purpose and document authority

This TRD translates the approved product requirements into implementable technical requirements for the multi-company Quality Assurance Management System for furniture and handicraft manufacturing.

The PRD remains the source of product scope and business behaviour. This TRD defines system boundaries, components, data structures, API contracts, security controls, performance requirements, deployment expectations, and technical acceptance criteria.

Where the PRD/addenda do not select a specific vendor or framework, this document states a requirement and marks the implementation choice **TBD**. Developers must not silently convert a recommendation into an approved technology decision.

## 2. Product scope and release boundaries

### 2.1 Phase 1 modules
- Company and user management.
- Product, customer, sales-order and production-order masters.
- CAD drawing management and versioning.
- Inline QC, Midline QC and Final QC.
- Rework and rejection management.
- Camera-based QC evidence capture and private evidence storage.
- Dashboards, reports, notifications and audit logs.

### 2.2 Future architecture support; not Phase 1 delivery
- Raw Material QC.
- Component QC.
- Assembled White Goods QC.
- Advanced defect analytics and supplier quality ratings.
- Advanced production analytics.

### 2.3 Out of scope unless separately approved
Inventory, purchasing, accounting, ERP, supplier portals, offline inspection, AI defect detection, and automatic CAD defect recognition.

### 2.4 Product-specific configuration
- Inline QC default sample: first five pieces of each production-order product line.
- Midline sampling: configurable by fixed quantity, percentage, batch, milestone, or manager-entered quantity with reason.
- Product-specific polishing sequence: configurable; the system must not assume one universal sequence.
- Category-level checklists and product-specific testing configuration must be supported.
- Additional standardized photo-frame, product test, complaint portal, defect recurrence, floor analytics, CAPA and WhatsApp requirements from PRD Addendum v1.2 must be implemented only according to the approved release scope. Confirm whether each is Phase 1 or a later release before sprint commitment.

## 3. System context and architecture

### 3.1 Logical architecture

```text
Web Client (desktop / tablet / mobile)
        |
 HTTPS / REST
        |
API Gateway / Web Application
        |
        +-- Authentication & Authorization
        +-- Tenant Context / RBAC
        +-- QC Workflow & Decision Engine
        +-- Master Data & Order Services
        +-- Evidence Upload / Retrieval Service
        +-- Reporting & Export Service
        +-- Notification Service
        +-- Audit Event Service
        |
        +---------------- PostgreSQL
        |
        +---------------- Private Object Storage
        |
        +---------------- Background Job Queue
        |
        +---------------- Redis (optional, measured need)
        |
        +---------------- Email / WhatsApp / Monitoring providers
```

### 3.2 Architectural principles
- Modular application with a common QC engine and independently configurable inspection stages.
- Multi-tenant by design; all company-owned records are tenant-scoped.
- REST API is the authoritative interface between clients and backend.
- PostgreSQL is the system of record.
- QC evidence is stored in private object storage, not as public URLs or large database blobs.
- Workflow state changes and quantity accounting are enforced on the backend.
- Submitted inspections and original evidence are immutable; corrections create auditable amendment/reinspection records.
- Integrations and background workers use explicit tenant context and least-privilege credentials.
- Start with a maintainable modular monolith unless measured scale or team boundaries justify services. Microservices are not a default requirement.

### 3.3 Technology decisions requiring approval
| Area | Requirement / baseline | Selection |
|---|---|---|
| Frontend | Responsive web application | TBD |
| Backend | REST API, modular service boundaries | TBD |
| Database | PostgreSQL | Confirmed by PRD |
| ORM/query layer | Safe parameterized access and migrations | TBD |
| Object storage | Private bucket/container | Provider TBD |
| Authentication | Vetted identity provider/library | TBD |
| Cache/queue | Redis or managed queue only when justified | TBD |
| Hosting | Application close to database region | TBD |
| CDN | Static assets and public non-sensitive assets | Provider TBD |
| Monitoring | OpenTelemetry-compatible tracing and RUM | Provider TBD |
| Email | Transactional email provider | TBD |
| WhatsApp | Official WhatsApp Business integration only if approved | TBD |

## 4. Application modules and responsibilities

### 4.1 Identity, company and access
- Create/manage companies and company profiles.
- Provision users and assign roles within a company.
- Maintain company membership status and role history.
- Enforce authentication and authorization on every API request.
- Platform Super Admin can manage tenant provisioning; routine access to tenant QC evidence is not implied.

### 4.2 Product and drawing master
Product fields include SKU, name, description, category, images, material, dimensions, finish, construction specifications, CAD drawing references/version, QC checklist, polishing workflow, inspection requirements and active status.

A product may have multiple CAD drawing versions. Inspection records must retain the drawing version used at the time of inspection.

### 4.3 Customer and order management
- A production order may contain multiple product lines.
- Each product line has its own QC workflow.
- A product line may be split into production batches.
- Inspections link to the relevant company, order, order line, product, batch and drawing version.
- Order/customer references must be tenant-scoped.

### 4.4 QC engine
One shared inspection engine supports Inline, Midline and Final QC. Stage-specific rules are configuration, not duplicated code paths.

An inspection must support:
- Assignment and inspector identity.
- Stage, order, line, batch and product context.
- Checklist answers: Pass, Fail, Not Applicable.
- Measurement values, units, remarks and required evidence.
- Defect records and CAD annotations.
- Inspected quantities and outcome quantities.
- Submission, review, approval, rework, rejection and reinspection history.

### 4.5 Rework and rejection
Rework is a dedicated entity and workflow, not merely a status flag on an inspection. Record defect linkage, assignment, responsible person/department, target date, progress, before/after evidence, completion and reinspection result.

Rejected quantity must remain blocked from production clearance or dispatch unless an authorized disposition process is completed.

### 4.6 Evidence service
- Capture mandatory evidence through the in-app camera flow; device gallery upload is not permitted for mandatory QC evidence unless product policy is changed.
- Camera access requires HTTPS and explicit device permission.
- Apply server-generated timestamp and company/inspection watermark.
- Preserve original evidence and content hash; create optimized display derivatives separately.
- Store evidence privately and authorize every view/download.
- Inspection submission must fail if required evidence has not been securely received and verified by the server.
- Show pending, failed and completed upload states.
- Browser controls cannot guarantee prevention of screenshots; do not claim otherwise.

### 4.7 Reporting and dashboards
Reports include QC summary, defect, rework, inspector performance and stage-wise/company-wise views. Filters include date range, SKU, category, stage, inspector, defect category and status. Export formats: PDF, Excel and CSV, subject to permission and export audit.

### 4.8 Addendum features
The addendum introduces standardized camera framing, category-level test templates, product test configurations, defect recurrence analysis, floor/factory complaint intake, CAPA, and optional WhatsApp intake. These need explicit release prioritization and detailed acceptance criteria before implementation. They must use the same tenant, defect, evidence, audit and authorization foundations.

## 5. Workflow and state machines

### 5.1 Inspection state machine
```text
Draft -> Assigned -> In Progress -> Submitted -> Under Review
                                           |          |
                                           |          +-> Approved
                                           |          +-> Rework
                                           |          +-> Rejected
                                           +-> Reinspection (new linked record)
```
Actual allowed transitions depend on role, stage configuration and approval policy. Backend validates transitions; frontend only reflects permitted actions.

### 5.2 Rework state machine
```text
Rework Assigned -> In Progress -> Completed -> Awaiting Reinspection
                                                   |
                                                   +-> Passed
                                                   +-> Rework Again
                                                   +-> Rejected
```

### 5.3 Production state machine
```text
Awaiting Inline QC -> Inline Inspection -> Inline Clearance
-> Production In Progress -> Midline QC -> Production Completed
-> Final QC -> Dispatch Clearance
```
A product/order line cannot advance past mandatory QC gates without server-confirmed clearance.

### 5.4 Quantity invariants
For each inspected quantity, accepted + rework + rejected must equal the dispositioned inspected quantity, unless a formally defined partial/undispositioned state is supported. A physical unit must never be counted twice as accepted. Dispatch eligible quantity is based only on final-QC-cleared quantity. Rework quantities become eligible only after successful reinspection.

## 6. Data architecture

### 6.1 Database requirements
- PostgreSQL primary relational database.
- UUID primary keys.
- Foreign keys and tenant-aware relationships.
- Database transactions for inspection submission, approval and quantity updates.
- Unique inspection reference numbers within the approved scope.
- `company_id`/`tenant_id` on every company-owned record.
- Soft deletion only for eligible master data.
- No hard deletion of submitted inspection evidence or immutable inspection history.
- Record important state transitions and actor identity.
- Database migrations must be versioned, reviewed and reversible where practical.

### 6.2 Core entities

| Entity/table | Purpose |
|---|---|
| companies | Tenant/company master |
| users | User identity/profile |
| roles / permissions | Authorization definitions |
| tenant_memberships | User-to-company membership and status |
| products | Product master |
| product_drawings | CAD drawing files and versions |
| product_checklists | Category/product checklist templates |
| customers | Customer master |
| sales_orders | Sales order master |
| production_orders | Production order master |
| production_order_items | Product lines and quantities |
| production_batches | Batch information |
| qc_stages | Configurable QC stages |
| qc_inspections | Inspection master |
| qc_inspection_items | Checklist responses and measurements |
| qc_inspection_quantities | Accepted/rework/rejected quantities |
| qc_defects | Defect records |
| qc_evidence | Evidence metadata and storage object references |
| qc_annotations | CAD drawing defect markings |
| rework_orders | Rework assignments and state |
| rework_events | Rework history |
| qc_approvals | Approval history |
| notifications | In-app/email notification records |
| audit_logs | Append-only audit history |

Additional addendum entities, if approved for the release: `qc_test_templates`, `qc_product_test_configs`, `qc_test_results`, `qc_photo_templates`, `qc_photo_evidence`, `qc_complaints`, `qc_complaint_events`, `qc_defect_patterns`, `qc_capa`, `qc_capa_verifications`, `factory_floors`, `factory_departments`, `whatsapp_messages`.

### 6.3 Key relationships
- One company has many users/memberships, products, customers and orders.
- One product has many drawing versions and checklist/template associations.
- One production order has many product lines.
- One product line may have many production batches.
- One batch has many inspections.
- One inspection has many checklist responses, defects, evidence items and approval events.
- One defect may create multiple rework attempts.
- Reinspection is a new inspection linked to the prior inspection/rework record.
- Every relationship must enforce same-tenant ownership.

### 6.4 Indexing and integrity
Create indexes for tenant ID plus common lookup/filter fields, foreign keys, order numbers, SKU, stage/status, inspector, created date and workflow assignment. Use composite unique constraints where uniqueness is tenant-scoped. Use composite foreign keys where required to prevent cross-tenant references. Avoid indexing every column; validate with query plans and production-like data.

## 7. API requirements

### 7.1 API conventions
- Version APIs (for example `/api/v1`).
- JSON request/response by default; multipart or pre-signed upload flow for files.
- Consistent error envelope with machine-readable code, safe message and correlation ID.
- Pagination on list endpoints; enforce maximum page size.
- Filtering and sorting allowlists; never interpolate raw client sort/query text into SQL.
- Idempotency keys for retryable create/submit actions where duplicate operations are harmful.
- Server timestamps are authoritative.
- Every endpoint authenticates, authorizes, validates tenant context and writes required audit events.

### 7.2 Endpoint groups
| Group | Example endpoints |
|---|---|
| Auth | `POST /api/v1/auth/login`, `POST /logout`, `GET /me`, password reset routes |
| Companies | `GET/POST /api/v1/companies`, `GET/PATCH /companies/{id}` |
| Products | `GET/POST /api/v1/products`, `GET/PATCH /products/{id}` |
| Drawings | `GET/POST /api/v1/products/{id}/drawings`, version detail |
| Orders | `GET/POST /api/v1/production-orders`, order detail/update |
| QC inspections | `GET/POST /api/v1/qc/inspections`, detail, submit, approve, reinspect |
| Evidence | upload initiation, upload completion, authorized evidence view |
| Rework | list/create, assign, update progress, complete |
| Reports | QC summary, defects, rework, inspector performance |
| Admin | users, roles, permissions, settings |
| Optional complaints | create complaint, list permitted complaints, status/event updates |
| Optional integrations | verified webhook endpoint for approved provider |

These are endpoint groups, not a final OpenAPI contract. Request/response schemas, status codes and permission requirements must be specified in OpenAPI before implementation is considered complete.

### 7.3 Upload flow
1. Client requests upload authorization for a specific inspection/complaint and evidence category.
2. Server authenticates and authorizes the user and validates file constraints.
3. Server creates a pending evidence record and a random object key.
4. Client uploads to private storage using a short-lived upload authorization.
5. Server verifies object existence, size, format and processing status.
6. Server calculates/records content hash and server timestamp; watermark/derivative processing occurs in a controlled service.
7. Evidence record becomes available only after successful verification.
8. Inspection submission checks that all mandatory evidence is verified and linked.

## 8. Security and privacy requirements

- HTTPS throughout.
- Secure authentication and session management; MFA for privileged roles.
- Role-based authorization and company-level tenant isolation.
- PostgreSQL RLS enabled and forced for tenant-owned tables; application role must not bypass RLS.
- Tenant/user context set transaction-locally from verified server identity.
- Private object storage; no public evidence buckets.
- Short-lived authorized access URLs; every download checked against tenant and record permissions.
- Server-side validation and parameterized SQL.
- Rate limits on authentication, reset, invitations, complaint intake, upload and public webhooks.
- CORS allowlist, CSRF protection for cookie sessions, secure headers and safe error handling.
- Secrets stored in managed secret storage; no secrets in source or frontend bundles.
- Audit logs include user, company, action, entity, prior/new values where applicable, server timestamp and request/device context where appropriate.
- Submitted inspections are immutable; amendments preserve original record and reason.
- Evidence retention, backup, deletion and legal-hold policies must be defined.
- Privacy notices, Terms and any age verification must reflect actual product practices and receive legal review.
- Session replay/keystroke capture is disabled unless specifically approved, disclosed and configured to exclude sensitive data.

Refer to `auth.md`, `security.md`, `rls_policies.md`, `env.md`, `threat_model.md`, and `privacy_compliance.md` for detailed controls.

## 9. Performance, reliability and scalability

### 9.1 Baseline targets
- Normal page response target: under 2 seconds, as specified by the PRD; define measurement percentile and test conditions during discovery.
- Monthly availability target: 99.5%.
- Support desktop, tablet and mobile browsers (Chrome, Edge, Safari).
- Automated database and evidence backups.
- Scale across multiple companies without cross-tenant leakage.

### 9.2 Required engineering optimizations
- Skeleton loading states for data-dependent views.
- WebP/AVIF derivatives where supported; preserve original evidence unchanged.
- Lazy-load below-the-fold images and CAD previews.
- Prevent duplicate in-flight API requests.
- Debounce search/autocomplete.
- Paginate API results and virtualize long lists.
- Fix N+1 queries and select only required database columns.
- Parallelize independent requests.
- Add indexes for measured common queries and use connection pooling.
- Brotli/Gzip compression and browser caching for static assets.
- CDN for static assets; never expose private QC evidence through a public CDN path.
- Redis caching only with tenant-safe keys, invalidation and measured justification.
- Background job queue for image processing, exports, notifications and other slow tasks.
- External API timeouts, bounded retries and circuit-breaker behaviour where appropriate.
- Split JavaScript by route/page; defer non-critical third-party scripts; self-host fonts and limit font weights.
- Prevent unnecessary UI re-renders.
- OpenTelemetry tracing, structured logs and real-user monitoring.
- Test on low-end phones and slow networks.
- Keep application servers close to the database region.
- SSR/build-time rendering only where supported by the selected framework and justified by user experience/SEO.
- AI token streaming is not implied by this QA scope; add only if an AI feature is separately approved.

### 9.3 Performance governance
Establish performance budgets in discovery. Measure p50/p95/p99 latency, API error rate, database query latency, page load metrics, image processing duration, queue age and upload failure rate. Do not add Redis, multi-instance load balancing or SSR solely as checklist items; select them based on measured load and hosting architecture.

## 10. Evidence, media and file handling

- Accepted upload types and maximum sizes must be configurable and documented.
- Validate actual file signatures, not only filename or browser MIME type.
- Generate storage keys server-side; prevent path traversal.
- Store originals privately; create derivatives separately.
- Preserve metadata needed for traceability, including uploader, tenant, related record, evidence category, server timestamp, hash and processing state.
- Watermark should include approved company branding and inspection reference/time information.
- CAD drawing version is immutable once referenced by a submitted inspection.
- Access to sensitive evidence is logged.
- Backup and restore must cover database metadata and object data consistently.

## 11. Notifications and integrations

- Notifications are triggered by defined workflow events (assignment, submission, approval, rework, rejection, reinspection, dispatch clearance).
- Notification delivery must not be the source of truth for workflow state.
- Retry failures through a queue and prevent duplicate notifications using idempotency/event IDs.
- Email provider credentials remain backend-only.
- WhatsApp integration is optional and must use the official provider API/webhook model if approved. Verify webhook signatures, prevent replay, validate payloads, rate-limit and map messages to a tenant only through trusted configuration.
- External calls require timeouts and safe retry policies.

## 12. Audit, logging and observability

- Maintain append-only audit events for sensitive actions and workflow transitions.
- Every request should have a correlation ID propagated through API, database logs, background jobs and integrations.
- Never log passwords, tokens, session cookies, private signed URLs or unnecessary personal data.
- Monitor auth failures, role changes, unusual exports, cross-tenant denials, evidence access anomalies, queue backlogs and upload failures.
- Use OpenTelemetry-compatible traces and metrics; configure retention and access restrictions.
- Security events must be distinguishable from ordinary application logs.

## 13. Backup, disaster recovery and availability

- Automate PostgreSQL backups and object-storage protection/versioning as supported by provider.
- Encrypt backups at rest and restrict restore permissions.
- Define RPO and RTO with business owners before production; values are TBD.
- Perform scheduled restore tests, not just backup-success checks.
- Document regional outage, credential compromise, accidental deletion and corrupted evidence recovery procedures.
- Ensure restored evidence metadata and object references remain consistent.

## 14. Testing strategy

### 14.1 Automated tests
- Unit tests for QC decision rules, quantity arithmetic, sampling rules and state transitions.
- Integration tests for database transactions, tenant isolation, RLS, uploads, evidence verification and background jobs.
- API contract tests from OpenAPI.
- End-to-end tests for Inline, Midline, Final QC, rework, rejection, reinspection and dispatch clearance.
- Permission tests for every role and sensitive resource.
- Negative tests for guessed UUIDs, altered tenant IDs, cross-company joins, exports and evidence downloads.
- Performance/load tests using production-like volumes and concurrency.
- Browser/device tests for camera permission, capture framing, upload interruption and retry behaviour.
- Backup restoration and migration tests.

### 14.2 Required business acceptance scenarios
1. Super Admin creates two separate companies.
2. Company A cannot access Company B records.
3. Company Admin manages users and roles in own company.
4. Product supports multiple CAD drawing versions.
5. Production order supports multiple product lines and batches.
6. Inline QC creates five required sample inspections per product line.
7. Inspector opens CAD drawing on mobile and marks a defective panel.
8. Inspector captures live photo; watermark is correct.
9. Device gallery cannot be used for mandatory QC evidence.
10. Failed inspection creates a rework order.
11. Rework requires before/after photos.
12. Original inspection photos remain accessible and unchanged.
13. Reinspection creates a new linked inspection record.
14. Partial pass/rework/rejection quantities calculate correctly without double counting.
15. Production cannot bypass required QC clearance.
16. Final QC controls dispatch eligibility.
17. Critical events appear in audit logs.
18. Reports show accurate company-wise and stage-wise results.

## 15. Deployment and environments

- Separate development, staging and production environments.
- Separate credentials and data per environment.
- CI/CD runs tests, migrations checks, static analysis, dependency scanning and secret scanning.
- Production deployment uses managed secrets and least-privilege service identities.
- Database migrations are applied in a controlled release step with backup/rollback plan.
- Static assets are versioned and cached; private evidence is never made public by deployment configuration.
- Use health checks and graceful shutdown for app instances and workers.
- Roll back application releases safely; database rollback must be planned per migration.
- Production access is restricted and audited.

## 16. Technical delivery milestones

| Milestone | Technical deliverable | Exit gate |
|---|---|---|
| M1 | Architecture, database, auth foundation | Tenant model and security design reviewed |
| M2 | Company, user, role management | Cross-tenant tests pass |
| M3 | Product, CAD, customer, order masters | Versioning and tenant integrity pass |
| M4 | Shared QC engine and Inline QC | Five-piece sample and clearance rules pass |
| M5 | Camera and evidence service | Private upload, watermark, hash and access tests pass |
| M6 | Rework and rejection | Quantity/state invariants pass |
| M7 | Midline QC | Configurable sampling passes |
| M8 | Final QC and dispatch clearance | Dispatch quantity rules pass |
| M9 | Dashboard and reporting | Company-scoped report accuracy passes |
| M10 | Security, performance and production launch | Release checklist signed off |

## 17. Open technical decisions

1. Frontend framework and rendering approach.
2. Backend language/framework and API schema tooling.
3. Authentication provider and session/token model.
4. Hosting provider, region and deployment topology.
5. Object storage provider and upload strategy.
6. Queue and cache technology.
7. Email provider and notification channels.
8. Whether complaint portal, CAPA, defect recurrence, photo framing and WhatsApp are included in Phase 1.
9. Final retention periods, RPO/RTO and performance percentile targets.
10. Final role matrix, floor/department scope and support break-glass model.

## 18. Definition of done

A feature is not complete until:
- Business rules are implemented on the server.
- Tenant and role authorization is enforced and tested.
- Database constraints and migrations are included.
- API contracts and error cases are documented.
- Audit events are emitted where required.
- Evidence/privacy controls are applied where relevant.
- Automated tests, including negative authorization tests, pass.
- Performance and accessibility implications are reviewed.
- User-facing loading, empty, error and retry states are implemented.
- Documentation and operational runbooks are updated.

**Final technical principle:** One common QC engine, multiple configurable inspection stages, centralized private evidence management, strict company-level isolation, and complete auditability.
