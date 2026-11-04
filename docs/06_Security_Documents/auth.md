# Authentication, Authorization & Account Policy

**Status:** Requirements; implementation and legal review required.

## Identity and provisioning
- Every person has an individual account. Shared accounts are prohibited.
- Every user must have an active membership in a company/tenant, except explicitly designated platform operators.
- Use UUIDs for internal identifiers. Authentication and authorization are separate checks.
- Default to invitation/admin-provisioned accounts; unrestricted public sign-up is not approved by the current product requirements.
- Invitations must be random, single-use, expiring, stored hashed, and bound to a tenant and intended role.
- Company admins may invite/manage users only inside their own tenant. Users cannot choose their own tenant or privileged role.
- If public registration is later approved, require verified identity channel, abuse protection, rate limits, and tenant approval before data access.

## Login
- Use a vetted identity provider/authentication library; do not invent cryptography.
- TLS only. Hash passwords with a modern password-hashing algorithm such as Argon2id, or use the identity provider's managed equivalent.
- Generic login and password-reset responses must resist account enumeration.
- Rate-limit login, verification, invitation, and recovery endpoints.
- Require MFA for platform and company administrators; require re-authentication/step-up MFA for sensitive actions.
- Never log passwords, reset tokens, MFA codes, session cookies, or access/refresh tokens.

## Sessions
- For browser sessions, prefer Secure, HttpOnly, appropriately SameSite cookies and CSRF protection.
- Do not store long-lived bearer tokens in browser local storage.
- If token-based auth is selected, use short-lived access tokens and rotating refresh tokens; detect reuse and revoke the token family.
- Provide sign-out-all-sessions. Revoke sessions after password reset, account disablement, suspected compromise, role removal, or tenant membership removal.
- Define idle and absolute timeouts during security design; exact durations are TBD.
- Record security events without recording credentials or tokens.

## Password recovery
- Return generic responses regardless of whether an account exists.
- Use high-entropy, single-use, expiring reset tokens; store only token hashes.
- Rate-limit requests and attempts. Invalidate used/expired tokens and revoke active sessions after reset.
- Notify the user after a successful reset. Support staff must never view or set a user's password.
- Privileged-account recovery requires stronger verification and an auditable approval path.

## Roles
See `rls_policies.md`. A valid login never grants access to all companies. Enforce authorization on every server request and every evidence download.

## Age verification
The current PRD does not define a minimum age or legal basis for collecting age data. Do not invent an age gate or collect identity documents by default. Product owner and legal counsel must decide whether a minimum age applies, which jurisdictions apply, and what proportionate method is lawful. Prefer minimal verification (eligibility assertion/date band) over collecting full DOB or identity documents where possible. If approved, restrict access until verification is complete and record the policy version and outcome. Do not retain identity-document images unless specifically approved and necessary.

## Terms & Conditions
Before first use, present the applicable Terms and record user ID, tenant ID, version/content hash, server timestamp, locale, and acceptance method. Preserve historical acceptances. Require renewed acceptance for material changes where legally required. Terms should cover permitted use, account responsibilities, acceptable use, evidence integrity, prohibited access, service availability, suspension/termination, liability, disputes, and contact details.

**Legal review required:** this document is not a final contract.

## Privacy Policy
The policy must accurately describe collection and use of account, company, employee, role, floor/department, SO/item/order, inspection, test, defect, rework/rejection, complaint, photo/evidence, audit, session, device, and integration data. Explain purposes and lawful bases, recipients/processors, hosting locations and cross-border transfers, retention, user rights/request channels, security, breach handling, and contact details. Describe WhatsApp data flows if enabled. Do not use QC photos for marketing, model training, or unrelated purposes without a separate approved basis and notice.

Legal counsel must confirm applicable Indian privacy law and any other relevant jurisdictions. The policy must match actual system behaviour and vendors.

## Account lifecycle and acceptance tests
Support invited, active, suspended, disabled, and deleted/anonymised states subject to legal retention. Offboard promptly. Preserve QC/evidence history according to retention rules when a user is disabled.

- [ ] Uninvited users cannot create tenant membership.
- [ ] Every API request is independently authorized.
- [ ] MFA is enforced for privileged roles.
- [ ] Reset tokens are single-use, expiring, hashed; sessions are revoked after reset.
- [ ] Policy versions and acceptance timestamps are retained.
- [ ] Age verification remains unimplemented until approved.
- [ ] No authentication secrets appear in logs.
