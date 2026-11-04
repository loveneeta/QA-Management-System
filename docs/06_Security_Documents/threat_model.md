# Threat Model

**Primary outcomes:** prevent factory/company data leakage and account takeover. This is an initial model; validate it with engineering and the product owner.

## System
Multi-company QA application with REST API, PostgreSQL, private QC evidence storage, RBAC, inspections, test results, rework/rejection, employee complaints, defect analytics, CAPA, audit logs, and optional WhatsApp Business integration.

## Assets
- Credentials, MFA factors, sessions and recovery channels.
- Tenant/company data, employees, customers, SO numbers, item codes and orders.
- QC templates, inspections, test results, approvals, rework/rejection records.
- Original QC photographs, metadata, timestamps and content hashes.
- Employee complaints and reporter identity.
- Defect patterns, floor/factory analytics and CAPA.
- API keys, database/storage credentials and integration secrets.
- Audit logs, backups and security telemetry.

## Threat actors
External attackers; malicious or compromised employees; former employees with active accounts; compromised company admins; malicious integrations/webhook senders; accidental insiders; developers/AI agents introducing insecure changes; and support/platform operators misusing elevated access.

## Trust boundaries
1. Browser/mobile client to public API edge.
2. API to identity provider.
3. API to PostgreSQL using restricted role and transaction-scoped tenant context.
4. API to private object storage.
5. Background workers to database/storage with explicit tenant context.
6. Optional WhatsApp provider webhook to complaint intake.
7. Application/database/storage to monitoring and audit systems.

Authenticate, validate, authorize, and log safely at every boundary.

## Priority threats and controls

### T1 — Cross-tenant data leak (Critical)
An attacker changes a UUID, SO number, item code, filter, or API parameter to read another company's data.
**Controls:** derive tenant from verified membership; RLS enabled and forced; tenant-aware foreign keys; authorize every API and evidence download; test list/detail/search/export/report/nested paths.

### T2 — Account takeover (Critical)
Credential stuffing, phishing, weak recovery, stolen session, or leaked token compromises a user.
**Controls:** MFA for privileged roles; strong password hashing or managed identity; rate limits; secure rotating sessions; re-authentication for sensitive changes; session revocation; security notifications and monitoring.

### T3 — QC evidence disclosure (High)
A guessed or forwarded image URL exposes factory photos.
**Controls:** private bucket; authorize before issuing short-lived signed URL; no permanent public URLs; tenant/record checks; access logs and expiry.

### T4 — Evidence tampering/loss (High)
A user replaces a failed photo, edits an approved result, or deletes evidence.
**Controls:** immutable original; append-only history; content hash/server timestamp; separate derivatives; correction/reinspection workflow; restricted retention administration and audit.

### T5 — Privilege escalation (High)
A user changes role, tenant, floor, department, ownership, or approval fields through a crafted request.
**Controls:** server-side authorization; allowlisted writable fields; tenant-scoped admin roles; audited privileged grants; segregation of duties; negative tests.

### T6 — Malicious complaint/upload (High)
Complaint intake is flooded or receives malware, oversized files, malformed images, or script payloads.
**Controls:** authenticated employee access unless public intake is separately approved; rate limits/quotas; size limits; file signature validation; safe image processing; scanning where available; output encoding; idempotency.

### T7 — WhatsApp webhook spoof/replay (High if enabled)
Forged or replayed webhook messages create fake complaints.
**Controls:** verify provider signatures; validate account/source/message structure; replay/idempotency protection; rate limits; tenant routing; treat all content/attachments as untrusted; keep disabled until configured and reviewed.

### T8 — Secret exposure (High)
Database/storage/API key is committed or exposed in a frontend bundle/log.
**Controls:** secret manager; placeholder-only `.env.example`; CI secret scanning; no backend secrets in public build variables; rotation and revocation playbook.

### T9 — Injection, CSRF, SSRF (High)
Crafted input changes queries, runs script, triggers state changes, or makes server fetch internal resources.
**Controls:** parameterized SQL; context-aware output encoding; CSRF protection for cookie sessions; strict CORS/CSP; outbound URL allowlists; block private/link-local/metadata IP ranges; tests and dependency scanning.

### T10 — Audit manipulation (High)
A privileged user or compromised service alters/deletes inspection or access history.
**Controls:** append-only audit events; separate permissions; restricted retention administration; tamper-evident external export where appropriate; monitor deletion attempts and gaps.

## Release checklist
- [ ] Threat model reviewed and approved.
- [ ] Tenant-isolation tests pass using production-equivalent application DB role.
- [ ] Privileged roles use MFA.
- [ ] Recovery and session revocation tested.
- [ ] Evidence storage private; download authorization tested.
- [ ] Original evidence and audit history cannot be silently changed by normal users.
- [ ] Every endpoint validates inputs and authorizes server-side.
- [ ] Abuse-prone endpoints have rate limits and quotas.
- [ ] No secrets in repository or client bundle.
- [ ] Static analysis, dependency scan, and secret scan pass.
- [ ] Encrypted backup and restore test pass.
- [ ] Incident contacts/escalation documented.
- [ ] Terms and Privacy Policy legally approved.
- [ ] WhatsApp signature/replay tests pass if integration is enabled.

## Decisions still required
1. Identity provider and session model.
2. Invitation-only versus any public registration.
3. Final role names, permissions, and segregation-of-duties rules.
4. Floor/department restrictions and who grants them.
5. Hosting, database, object storage, email, and monitoring vendors.
6. Retention/deletion periods for evidence, complaints, and audit logs.
7. Whether complaints require login or an external intake flow.
8. Whether WhatsApp is in the first release.
9. Minimum age, if any, and lawful verification method.
10. Applicable jurisdictions and privacy obligations.
