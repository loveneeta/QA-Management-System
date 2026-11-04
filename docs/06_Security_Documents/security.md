# Mandatory Security Rules

These rules apply to developers, CI automation, and AI coding agents. Security requirements override convenience and UI requirements.

## Non-negotiable
1. No secrets in source code, Git, frontend bundles, source maps, screenshots, logs, or support bundles.
2. Validate every untrusted input: type, length, format, range, allowlisted value, file signature, and tenant-scoped relationships.
3. Authorize every operation server-side. Hiding a UI control is not authorization.
4. Enforce tenant isolation in PostgreSQL RLS as well as API authorization.
5. Rate-limit public and abuse-prone endpoints: login, reset, invitations, verification, complaint intake, uploads, search, and webhooks.
6. QC evidence storage must be private. Authorize each download and issue only short-lived signed URLs.
7. Preserve original evidence. Derived/compressed images must be separate and traceable to the original.
8. Audit privileged and sensitive actions with actor, tenant, action, target, server timestamp, outcome, and correlation ID.
9. Apply least privilege to users, database roles, services, integrations, and storage.
10. Fail closed when identity, tenant context, policy checks, or signatures are missing or invalid.
11. Redact passwords, tokens, signed URLs, keys, and unnecessary personal data from logs.
12. Use synthetic/anonymised test data unless production data use is explicitly approved.

## AI-agent rules
- Read `auth.md`, `security.md`, `rls_policies.md`, `env.md`, and `threat_model.md` before security-sensitive changes.
- Preserve tenant isolation, immutable evidence, audit history, and QC workflow rules.
- Never weaken or bypass authentication, authorization, RLS, validation, rate limits, CSRF, or audit logging to make tests pass.
- Never create public buckets, wildcard credentialed CORS, hard-coded master passwords, shared admin accounts, or unrestricted admin endpoints.
- Never trust client-supplied user ID, tenant ID, role, floor, department, ownership, or approval state.
- Do not mark an inspection approved, complaint resolved, or evidence uploaded optimistically before server confirmation.
- Add negative security tests for every authorization-sensitive change.
- Explain security impact, migration, and rollback in change summaries.
- Stop and request human approval if a change requires weakening a control or changing the threat model.

## Input/API protections
- Use parameterized SQL; encode output safely to prevent XSS.
- Use allowlists for roles, QC stages, defect types, complaint states, and evidence categories.
- Enforce body, image, attachment, and request-rate limits server-side.
- Generate storage object keys server-side; never use user paths as object keys.
- Validate file signature, MIME, dimensions, and allowed format; browser MIME is untrusted.
- Prevent SSRF by restricting outbound destinations and blocking private, link-local, and metadata IP ranges.
- Validate SO number and Item Code against tenant-owned records where required.
- Use restrictive CORS, CSRF protection for cookie sessions, secure headers, timeouts, pagination, and safe error messages.
- Use idempotency keys for retryable create operations where duplicates are harmful.

## Database and evidence
- Enable and FORCE RLS on tenant-owned tables.
- Application DB role must not own protected tables and must not have BYPASSRLS.
- Set user/tenant context transaction-locally; prevent pooled connection context leakage.
- Test SELECT/INSERT/UPDATE/DELETE, joins, exports, background jobs, and storage metadata for cross-tenant leakage.
- Keep audit events append-only for normal application roles.
- Do not claim browsers can prevent screenshots. Use access control, watermarking, policy, and auditability.

## Monitoring and release
- Alert on repeated login failures, role changes, unusual exports, cross-tenant denials, public-storage changes, and anomalous evidence access.
- Maintain incident response, credential rotation, encrypted backups, and restoration tests.
- CI must run secret scanning, dependency scanning, static analysis, auth/RLS tests, upload/download authorization tests, and rate-limit tests.
- Conduct an independent penetration test before sensitive production use and after major security architecture changes.
