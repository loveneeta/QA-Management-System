# Production Deployment Guide — QA Management System

## 1. System Architecture & Topology

The QA Management System is built for multi-tenant, high-assurance manufacturing quality management.

```
                      [ Client Browsers / Mobile Devices ]
                                      │
                                      ▼
                        [ Reverse Proxy / TLS / Ingress ]
                     (CSP, HSTS, X-Frame-Options, CSRF Filter)
                                      │
                   ┌──────────────────┴──────────────────┐
                   ▼                                     ▼
         [ Next.js Instance 1 ]                [ Next.js Instance 2 ]
                   │                                     │
                   └──────────────────┬──────────────────┘
                                      │
               ┌──────────────────────┼──────────────────────┐
               ▼                      ▼                      ▼
      [ PostgreSQL 18 ]     [ Shared Rate Limiting ]   [ Private Storage ]
   (RLS, WORM Triggers,      (rate_limit_entries table   (HMAC-SHA256 Encrypted
    Tenant Context Txns)       Atomic UPSERT Engine)      Private Evidence Files)
```

---

## 2. Infrastructure Requirements

- **Compute**: Minimum 2 Cores, 4GB RAM per Next.js app instance (recommended 4 Cores, 8GB for peak load).
- **Database**: PostgreSQL 18+ (managed service such as AWS RDS, GCP Cloud SQL, or hardened self-hosted cluster).
  - Extensions required: `uuid-ossp`, `pgcrypto`.
  - Max Connections: Set to accommodate total connection pools across app instances (e.g. `max_connections = 200`).
- **Storage**: Non-public persistent block/object storage mounted for private evidence files. Zero direct web server public access.

---

## 3. Database Roles & Security Setup

The system enforces strict role segregation at the PostgreSQL level:

1. **`qa_admin`**: Administrative role used solely for migrations, DDL schema maintenance, backups, and disaster recovery.
2. **`qa_app_user`**: Application runtime role configured with:
   - `NOSUPERUSER`
   - `NOBYPASSRLS`
   - `NOCREATEDB`
   - `NOCREATEROLE`
   All runtime queries execute under this restricted role. Tenant context is injected dynamically on every pooled connection:
   ```sql
   SELECT set_config('app.tenant_id', $1, true);
   SELECT set_config('app.user_id', $2, true);
   SELECT set_config('app.is_super_admin', $3, true);
   ```

---

## 4. Environment Variables Checklist

Ensure all variables in `docs/ENVIRONMENT_CONFIG.md` are populated before initiating deployment.
- High-entropy cryptographic keys (minimum 64 hex characters) must be generated using `crypto.randomBytes(32).toString('hex')`.
- Hardcoded fallback secrets are prohibited and will block release sign-off.

---

## 5. Deployment Step-by-Step

### Step 1: Clone Repository & Checkout Release Branch
```bash
git clone https://github.com/loveneeta/QA-Management-System.git
cd QA-Management-System
git checkout feature/m11-production-verification
```

### Step 2: Install Locked Dependencies
```bash
npm ci
```

### Step 3: Verify Integrity & Tests
```bash
npm run lint
npx tsc --noEmit
npm test
```

### Step 4: Build Production Assets
```bash
npm run build
```

### Step 5: Initialize / Migrate PostgreSQL Database
```bash
npm run db:setup
```

### Step 6: Start Application Cluster
```bash
npm run start
```
Alternatively, manage processes using PM2, Docker, or Kubernetes:
```bash
pm2 start npm --name "qa-management-system" -i max -- run start
```

---

## 6. Post-Deployment Verification

1. **Liveness Probe**: `curl -f http://localhost:3000/api/health` -> HTTP 200
2. **Readiness Probe**: `curl -f http://localhost:3000/api/ready` -> HTTP 200 (database latency < 500ms)
3. **Security Status**: Query `/api/system/security-status` as authorized QA Manager / Admin to verify all 10 release criteria pass.
4. **Digital Release Sign-Off**: Execute `/api/system/release-signoff` to mint the immutable cryptographic deployment certificate.
