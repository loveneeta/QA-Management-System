# QA Management System — Security Documents

This pack defines a security baseline, not proof that controls are implemented.

**Architecture basis:** multi-company QA application; REST API; PostgreSQL; private object storage for QC evidence; tenant isolation; RBAC; UUID identifiers; immutable inspection/evidence history; audit logs.

Read all five documents before implementing authentication, database access, uploads, integrations, or deployment.

**Decisions requiring approval:** identity provider; invitation versus public registration; final role names/scopes; hosting and storage providers; minimum age and verification method; privacy jurisdictions; retention periods; support/break-glass access.

Do not launch with placeholder legal policies, untested RLS, public evidence storage, or secrets in source code.
