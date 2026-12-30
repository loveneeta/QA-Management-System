> Out of date. Follow GO_ONLINE.md instead.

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
      [ PostgreSQL 18 ]     [ Shared Rate Limiting ]   [ Private Cloud Storage ]
   (RLS, WORM Triggers,      (rate_limit_entries table    (AWS S3 / Cloudflare R2
    Tenant Context Txns)       Atomic UPSERT Engine)      Private Evidence Vault)
```

---

## 2. Infrastructure Requirements

- **Compute**: Minimum 2 Cores, 4GB RAM per Next.js app instance (recommended 4 Cores, 8GB for peak load).
- **Database**: PostgreSQL 18+ (managed service such as AWS RDS, GCP Cloud SQL, or hardened self-hosted cluster).
  - Extensions required: `uuid-ossp`, `pgcrypto`.
  - Max Connections: Set to accommodate total connection pools across app instances (e.g. `max_connections = 200`).
- **Private Object Storage**: AWS S3 or Cloudflare R2 bucket with private ACL (public access strictly blocked). Zero public URLs.
- **Reverse Proxy**: NGINX / Cloudflare / AWS ALB with TLS 1.3, HTTP/2, and strict CSP headers.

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

## 4. Persistent Cloud Storage Setup (AWS S3 & Cloudflare R2)

### AWS S3 Configuration
1. Create a private S3 bucket (e.g. `noblecrafts-qa-evidence-prod`).
2. Enable Default Encryption (`AES256` or `aws:kms`).
3. Enable "Block all public access".
4. Create an IAM policy for the application role with least-privilege actions:
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
         "Resource": "arn:aws:s3:::noblecrafts-qa-evidence-prod/*"
       }
     ]
   }
   ```
5. Configure environment variables:
   ```env
   STORAGE_PROVIDER=s3
   S3_BUCKET=noblecrafts-qa-evidence-prod
   S3_REGION=us-east-1
   S3_ACCESS_KEY_ID=AKIA...
   S3_SECRET_ACCESS_KEY=...
   ```

### Cloudflare R2 Configuration
1. In Cloudflare Dashboard, create an R2 bucket (e.g. `noblecrafts-qa-evidence-prod`).
2. Generate an API token with `Object Read & Write` permissions.
3. Configure environment variables:
   ```env
   STORAGE_PROVIDER=r2
   R2_BUCKET=noblecrafts-qa-evidence-prod
   R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
   R2_ACCESS_KEY_ID=<access-key-id>
   R2_SECRET_ACCESS_KEY=<secret-access-key>
   ```

> [!IMPORTANT]
> The system enforces a **fail-closed security guardrail** in production: If `NODE_ENV === "production"` and no cloud storage credentials are configured (or if `STORAGE_PROVIDER` is set to `local`), the application immediately raises a `SECURITY_VIOLATION` exception. Ephemeral local storage is strictly prohibited in production.

---

## 5. Deployment Step-by-Step

### Step 1: Clone Repository & Checkout Release Branch
```bash
git clone https://github.com/loveneeta/QA-Management-System.git
cd QA-Management-System
git checkout feature/m12-production-readiness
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
Use `npm run online:setup`. Never run `db:setup` on a server: it sets passwords that are written in the code.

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

1. **Liveness Probe**: `curl -f https://qa.domain.com/api/health` -> HTTP 200
2. **Readiness Probe**: `curl -f https://qa.domain.com/api/ready` -> HTTP 200 (database latency < 500ms)
3. **Security Status**: Query `/api/system/security-status` as authorized QA Manager / Admin to verify all release criteria pass.
4. **Digital Release Sign-Off**: Execute `/api/system/release-signoff` to mint the immutable cryptographic deployment certificate.
