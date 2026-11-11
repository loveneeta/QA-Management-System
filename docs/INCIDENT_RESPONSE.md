# Incident Response Guide — QA Management System

## 1. Incident Classification & Severity Matrix

| Severity | Definition | Target Response | Target Resolution | Examples |
| :--- | :--- | :--- | :--- | :--- |
| **SEV-1 (Critical)** | Core outage, tenant isolation breach, data corruption, or audit trail compromise. | < 15 minutes | < 2 hours | Cross-tenant data leakage, database connection exhaustion, unauthorized release sign-off attempt. |
| **SEV-2 (High)** | Degradation of critical business workflow (e.g. final QC dispatch blocked, evidence upload down). | < 30 minutes | < 4 hours | High database latency (> 500ms), storage volume near capacity (> 90%), rate-limiting false positives. |
| **SEV-3 (Moderate)** | Non-critical feature impairment or minor UI anomaly not blocking physical manufacturing. | < 2 hours | < 24 hours | Report export timeout, non-blocking visual glitch. |

---

## 2. Incident Response Workflow

```
[ Detection / Alerting ]
           │
           ▼
[ Triage & Severity Assignment ]
           │
           ▼
[ Containment & Mitigation ] ──> (Rollback / Revoke Session / Isolate Connection Pool)
           │
           ▼
[ Root Cause Analysis (RCA) ] ──> (Query immutable audit_logs & system logs)
           │
           ▼
[ Remediation & Verification ] ──> (Automated test suite + sign-off check)
           │
           ▼
[ Post-Mortem & Preventative Actions ]
```

---

## 3. Playbooks for Common Production Scenarios

### Playbook A: Suspected Cross-Tenant Data Leakage
1. **Immediate Action**: Revoke active session tokens by invalidating active sessions:
   ```sql
   UPDATE sessions SET revoked_at = NOW() WHERE revoked_at IS NULL;
   ```
2. **Audit Inspection**: Review all tenant context changes in `audit_logs`:
   ```sql
   SELECT * FROM audit_logs WHERE created_at >= NOW() - INTERVAL '1 hour' ORDER BY created_at DESC;
   ```
3. **RLS Verification**: Run `npm run test:security` to confirm Row-Level Security policies are actively filtering tenant rows.

### Playbook B: Database Connection Exhaustion / Pool Starvation
1. **Probe Check**: Check `/api/ready` response payload for active vs idle pool connections.
2. **PostgreSQL Activity Query**:
   ```sql
   SELECT pid, usename, client_addr, state, query, age(clock_timestamp(), query_start) 
   FROM pg_stat_activity 
   WHERE state != 'idle' AND usename = 'qa_app_user' 
   ORDER BY age(clock_timestamp(), query_start) DESC;
   ```
3. **Mitigate**: Terminate idle-in-transaction connections:
   ```sql
   SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE state = 'idle in transaction' AND age(clock_timestamp(), state_change) > INTERVAL '30 seconds';
   ```

### Playbook C: Compromised Signing Key or Secret Exposure
1. **Rotate Keys**: Immediately generate a new 256-bit hex secret for `SESSION_SIGNING_KEY` and `SESSION_SECRET`.
2. **Invalidate Sessions**: Clear all active user sessions to force re-authentication.
3. **Audit Historical Sign-Offs**: Validate digital signatures on all recorded release certificates in `audit_logs` to detect unauthorized modifications.
