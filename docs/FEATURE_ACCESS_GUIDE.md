# Feature access and configuration

| Workflow | Where to open |
|---|---|
| Product categories and CAD revisions | Products → Create category / CAD viewer |
| DXF preview and dimension review | Products → CAD viewer → drawing revision |
| QC inspections | Inline QC, Midline QC, Final QC |
| Inspection corrections | Inspection → Details → Inspection amendments |
| Test and photo rules | Photo & test setup |
| Test results | Test results or Open test results on an inspection |
| Defect taxonomy | Quality → Defect types |
| Recurring defects | Quality → Pattern review → Scan recent defects |
| Complaints | Complaints → Report a problem; take or select photos |
| CAPA | Quality → CAPA tickets; open a ticket for actions and evidence |
| Heatmaps and trends | Quality → Analytics, or Reports → Floor heatmap & trends |
| Report exports | Reports → select report type and CSV, Excel or PDF |
| Background exports | Quality → Analytics → Background report exports |
| WhatsApp | Quality → Integrations → WhatsApp intake |
| Browser performance | Quality → Integrations → Workspace performance |
| MFA and recovery | Security settings; recovery code option at sign in |
| Members | Team → Invite Member / Edit member |

## WhatsApp setup

Set WHATSAPP_TENANT_ID, WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN,
WHATSAPP_ACCESS_TOKEN and WHATSAPP_GRAPH_VERSION on the server. The tenant ID
restricts channel configuration to one operator designated tenant per provider
configuration. Configure the Meta webhook at /api/whatsapp/webhook using HTTPS.
Register the business phone number ID in Quality → Integrations. Each employee
must have a unique phone number, including country code, in their user record.
The guided conversation starts with START and ends with SUBMIT.

Set CRON_SECRET and schedule authenticated GET requests to /api/cron/jobs and
/api/cron/quality-alerts. The Vercel configuration schedules jobs every five
minutes and quality alerts daily; hosting plans must support that frequency.
Live provider delivery remains unverified until credentials and a public HTTPS
endpoint are supplied. Review provider message-window rules before enabling.

## Monitoring and deployment

Set OTEL_EXPORTER_OTLP_ENDPOINT for server traces, or use the hosting platform's
OpenTelemetry integration. Set NEXT_PUBLIC_ENABLE_WORKSPACE_VITALS=true at build
time to collect signed-in browser performance samples. Establish retention and
access policies before enabling collection.

Apply the feature migration in each target environment after review:
`npm run db:migrate:features`. Use the restricted application database role.
Engineering must approve test limits and photo requirements before publication.

## Acceptance still required

Production storage, external WhatsApp delivery, real-device camera behavior,
independent penetration testing, dependency upgrades and factory acceptance
require environment-specific review. The traceability matrix and bug tracker
contain historical checkpoints; they are not a current sign-off.
