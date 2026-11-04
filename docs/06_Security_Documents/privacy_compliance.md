# Privacy, Legal Compliance & Third-Party Risk

**System:** QA Management System  
**Status:** Engineering control specification; jurisdictional legal review required  
**Purpose:** Address privacy and legal risks raised in the compliance review video without treating every statement in the video as a universally applicable legal rule.

## 1. Applicability rule

The application is intended as a multi-company factory QA platform. Its actual launch model, user locations, customer locations, marketing activity, analytics vendors, subscription model, and user-uploaded content model determine which laws apply.

Do not automatically apply US, California, German, or EU requirements to every user. Conversely, do not assume that operating from India makes foreign laws irrelevant when the service targets or processes data about people in those jurisdictions.

Before launch, document:
- Operator's legal entity and operating locations.
- Countries/states where users and customers are located or targeted.
- Whether users are employees/business users or general consumers.
- Whether children are an intended audience or are likely to use the service.
- All analytics, session replay, fonts, email, payment, storage, messaging, and support vendors.
- Whether the product has paid subscriptions, trials, automatic renewals, or marketing waitlists.
- Whether users can upload profile images, product images, QC evidence, drawings, or other third-party content.

## 2. Age and children's privacy

### Product requirement
The current QA product is a business/factory workflow system. The PRD does not specify a minimum age, child audience, or age-verification requirement.

### COPPA (United States)
COPPA generally applies to operators of child-directed websites/services and general-audience services with actual knowledge that they are collecting personal information from a child under 13. The FTC states that a general-audience service is not automatically required to ask every visitor's age; however, once the operator has actual knowledge that a user is under 13, COPPA obligations can be triggered. The FTC FAQ also describes neutral age-screening as an option where an operator chooses to screen users. Penalties can be up to the applicable adjusted maximum per violation; the FTC currently published figure in its guidance is $53,088 per violation, but actual penalties are case-specific. See FTC guidance in References.

### Required implementation decision
- Do not add a date-of-birth field simply because a video says every app must ask age.
- If the app is intended only for factory employees/contractors, use company-managed invitation and eligibility controls, and have counsel assess whether an age gate is required.
- If the service is child-directed or knowingly collects personal information from under-13 users in the US, implement the required parental notice/consent and other COPPA controls before collection.
- If a minimum age is adopted for business reasons, state it clearly in Terms and enforce it with a proportionate, privacy-minimising age-screen.
- Avoid collecting full DOB or identity-document images unless necessary and legally approved.

**Acceptance:** product owner and counsel record the audience, minimum-age decision, applicable jurisdictions, and age-verification approach before production.

## 3. Third-party fonts and external resources

### Risk
Dynamically loading fonts or other assets from a third party can disclose a visitor's IP address and request metadata to that provider. A 2022 Munich Regional Court decision awarded €100 in a specific Google Fonts case involving transmission of a visitor's dynamic IP address without consent. A later Munich decision rejected a claim where the claimant had not personally visited the website, showing that the issue is fact-specific and not a universal €100-per-visitor fine. See the cited decisions.

### Required controls
- Prefer self-hosted fonts and static assets for the QA application.
- Inventory all external origins loaded by each page, including fonts, analytics, maps, video, chat, error monitoring, and CAPTCHA.
- Do not load a third-party resource before the required legal basis/consent has been established where consent is required.
- Configure CSP `font-src`, `script-src`, `connect-src`, and `img-src` to approved origins only.
- Review vendor contracts, data processing terms, international transfer mechanisms, and retention.
- Re-test network requests after every analytics/tag-manager change.

**Acceptance:** production pages load required fonts locally where practical; a network audit documents every third-party request and the data disclosed.

## 4. Analytics, session replay, and keystroke capture

### Risk
Session replay tools may capture page content, form values, clicks, keystrokes, URLs, identifiers, and sensitive information. Depending on implementation, consent, disclosures, parties involved, and jurisdiction, collection can create privacy and wiretap/interception claims. California Penal Code § 637.2 provides statutory damages of the greater of $5,000 per violation or three times actual damages for an injured person under the relevant chapter; this does **not** mean every analytics session automatically creates a $5,000 liability. Whether a particular session-replay implementation violates CIPA is fact- and case-specific.

### Required controls
- Session replay is **off by default** until privacy/legal approval.
- Do not record passwords, MFA codes, payment details, identity documents, complaint free-text, employee personal data, QC evidence, or other sensitive fields.
- Mask form inputs and sensitive DOM regions; disable text-input capture and keystroke capture unless specifically approved.
- Prefer aggregated performance analytics and event counts over full session replay.
- Obtain consent where required before starting non-essential analytics/replay.
- Provide a clear privacy notice describing the vendor, purposes, data categories, retention, and controls.
- Configure short retention, access controls, vendor DPA, and deletion workflows.
- Do not send full SO details, employee names, image URLs, access tokens, or customer data as analytics event properties.
- Test the actual captured replay with synthetic data before enabling it.

**Acceptance:** no replay or keystroke capture runs before approval; automated/manual tests confirm sensitive fields are masked and excluded.

## 5. Marketing email, waitlists, and unsubscribe

### US CAN-SPAM
For commercial email subject to CAN-SPAM, requirements include accurate sender/header information, non-deceptive subject lines, identification of advertising where required, a valid physical postal address, a clear opt-out method, and honoring opt-outs within the statutory period. FTC guidance states that each separate violating email can be subject to penalties up to the adjusted maximum (currently shown in FTC guidance as $53,088), with liability depending on facts and enforcement. The law distinguishes commercial messages from certain transactional/relationship messages; not every operational email requires a marketing unsubscribe link.

### Required controls
- Classify every email as transactional/service, security, or marketing.
- Marketing and waitlist emails must include the legally required sender identity, postal address, and working unsubscribe mechanism for applicable jurisdictions.
- Maintain a suppression list and enforce opt-outs across campaigns and vendors.
- Process opt-outs promptly and never re-add a suppressed address without a lawful basis/valid new subscription.
- Use double opt-in where appropriate for evidence of subscription, but do not treat it as a substitute for legal compliance.
- Do not add employees/customers to marketing lists merely because they use the QA app.
- Keep service/security messages separate from marketing content.

**Acceptance:** send a test campaign; verify sender/address/unsubscribe display on mobile and desktop; verify opt-out suppression across all email tools.

## 6. Subscription, trial, and automatic-renewal disclosures

### Applicability
The current QA PRD does not specify Stripe subscriptions or consumer auto-renewal billing. This section applies only if the product later sells recurring subscriptions, paid trials, or continuous consumer services, especially to California residents.

### California example
California's Automatic Renewal Law requires clear and conspicuous renewal terms near the request for consent, affirmative consent, a retainable acknowledgment containing terms and cancellation information, and a cancellation method meeting statutory requirements. Amendments effective July 1, 2025 strengthened requirements. The claim that every non-compliant renewal is automatically a “gift” that must be refunded is not a reliable statement of the statute.

### Required controls if recurring billing is enabled
- Show price, billing frequency, trial duration, post-trial price, renewal date/period, and cancellation terms adjacent to the purchase/consent action.
- Obtain affirmative consent to recurring billing and retain evidence of that consent and the exact terms/version.
- Send a durable confirmation/receipt with renewal and cancellation details.
- Provide an easy cancellation path meeting the applicable jurisdiction's rules.
- Send legally required renewal/trial reminders and price-change notices.
- Ensure Stripe configuration, checkout UI, receipts, customer portal, and backend subscription state agree.
- Never rely solely on Stripe's default checkout without verifying the actual jurisdictional disclosures and cancellation journey.

**Acceptance:** legal/product review of checkout screenshots, test transactions, consent records, reminder emails, and cancellation flow before paid subscriptions launch.

## 7. User-uploaded images and copyright / DMCA

### Important correction
A $6 DMCA designated-agent registration is not a universal copyright licence or a guarantee against liability. Under US DMCA §512, certain online service providers that host user-directed content may qualify for a limitation on monetary liability (safe harbor) if they meet statutory conditions. These include designating and registering an agent, publicly posting agent contact information, implementing a repeat-infringer policy, and operating a compliant notice-and-takedown process. Safe harbor is conditional; failure to qualify does not automatically make the operator liable for every user upload. The Copyright Office currently lists a $6 fee per designation/amendment/resubmission.

### Relevance to this QA app
The app's principal uploads are QC photographs, drawings, and complaint evidence. These are not automatically the same as a public user-generated-content platform. If uploads are private, tenant-scoped business records, conduct a specific legal review rather than blindly assuming a DMCA registration is mandatory.

### Required controls
- Require users/company customers to confirm they have rights or permission to upload content.
- Prohibit uploads that infringe copyright, trademarks, privacy, or other rights.
- Provide a rights-holder complaint/takedown contact and documented review process.
- Preserve uploader, tenant, timestamp, record reference, and file hash.
- Restrict access to private uploads; do not publish them publicly by default.
- Establish a repeat-infringer policy if operating a service that relies on DMCA §512 safe harbor.
- If the service qualifies and intends to rely on US DMCA §512 safe harbor, designate/register an agent, publish agent details, and process valid notices/counter-notices as required.
- Do not remove evidence from an inspection history without preserving an audit record; for legal takedown, restrict access while retaining only what is lawful/necessary under the retention policy.

**Acceptance:** upload terms, rights-holder contact, complaint workflow, repeat-infringer policy, and any DMCA agent designation are reviewed for the actual service model.

## 8. India and other jurisdictions

The operator is based in India. Before launch, counsel must map applicable Indian privacy/data-protection, IT, consumer-protection, contract, employment, and cybersecurity obligations to the actual data flows and user groups. If EU/EEA or UK residents are targeted or their personal data is processed, assess GDPR/UK GDPR, ePrivacy/cookie rules, international transfer requirements, and local consumer rules. If US residents are targeted, assess federal and relevant state privacy, children’s privacy, email, auto-renewal, copyright, and interception laws.

This document is not a jurisdictional legal opinion and does not replace a counsel-led compliance assessment.

## 9. Third-party vendor inventory (mandatory)

Maintain a register with:
- Vendor/product and purpose.
- Data categories disclosed.
- Countries/regions where data is processed.
- Legal basis/consent dependency.
- Contract/DPA and subprocessors.
- Retention/deletion settings.
- Security configuration and owner.
- Whether the vendor receives personal data, QC evidence, or identifiers.
- Exit plan and data export/deletion process.

Initial vendors to review: fonts/CDN, analytics, session replay, error monitoring, email, authentication, payment (if any), object storage, WhatsApp Business API (if enabled), CAPTCHA, and support/chat.

## 10. Release checklist

- [ ] Jurisdiction and target-user assessment completed.
- [ ] Age/COPPA applicability decision recorded.
- [ ] Third-party network request inventory completed.
- [ ] Fonts are self-hosted where practical; external calls are documented.
- [ ] Session replay disabled unless approved; sensitive fields excluded.
- [ ] Marketing emails have correct identity, address, and unsubscribe handling where required.
- [ ] Transactional/security emails are classified separately.
- [ ] Subscription compliance controls are implemented before recurring billing is enabled.
- [ ] User-upload rights terms and takedown process are defined.
- [ ] DMCA agent decision is made if US safe-harbor reliance is relevant.
- [ ] Privacy notice, Terms, vendor DPAs, retention, and deletion processes reviewed by counsel.
- [ ] Evidence that all controls work is retained in the release checklist.

## 11. Primary references

- FTC, COPPA FAQ: https://www.ftc.gov/business-guidance/resources/complying-coppa-frequently-asked-questions
- FTC, CAN-SPAM compliance guide: https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business
- California Penal Code §637.2: https://law.justia.com/codes/california/code-pen/part-1/title-15/chapter-1-5/section-637-2/
- California Business & Professions Code §17601: https://law.justia.com/codes/california/code-bpc/division-7/part-3/chapter-1/article-9/section-17601/
- California Business & Professions Code §17602: https://law.justia.com/codes/california/code-bpc/division-7/part-3/chapter-1/article-9/section-17602/
- California Attorney General, Automatic Renewal Law consumer alert (4 September 2025): https://www.oag.ca.gov/news/press-releases/attorney-general-bonta-issues-consumer-alert-california%E2%80%99s-automatic-renewal-law
- Munich Regional Court I, 3 O 17493/20 (20 January 2022): https://www.gesetze-bayern.de/Content/Document/Y-300-Z-BECKRS-B-2022-N-612
- Munich Regional Court I, 4 O 13063/22 (30 March 2023): https://www.gesetze-bayern.de/Content/Document/Y-300-Z-BECKRS-B-2023-N-6354
- US Copyright Office, DMCA §512 resources: https://www.copyright.gov/512/
- US Copyright Office, DMCA Designated Agent FAQ: https://www.copyright.gov/dmca-directory/faq.html
