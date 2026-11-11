# Database Backup & Disaster Recovery Guide — QA Management System

## 1. Overview & Objectives

The QA Management System disaster recovery plan guarantees data durability, zero tenant data loss, and rapid recovery from infrastructure or logical failure events.

- **Recovery Point Objective (RPO)**: ≤ 1 hour (continuous WAL archiving and hourly snapshots).
- **Recovery Time Objective (RTO)**: ≤ 15 minutes for full database logical recovery.

---

## 2. Automated Disaster Recovery Verification Drill

The repository includes an end-to-end automated backup and restoration test harness:

```bash
npx tsx scripts/db_backup_restore_drill.ts
```

### Verified Drill Capabilities
1. **Logical Export**: Runs `pg_dump` with clean, if-exists, no-owner, and no-privileges flags to ensure clean portability.
2. **Integrity Check**: Verifies exported dump size exceeds baseline (1.4+ MB) and parses schema definitions.
3. **Isolated Target Database**: Generates a dynamic, isolated temporary target database (`qa_restore_drill_<timestamp>_<rand>`) on the PostgreSQL cluster.
4. **Actual Restoration**: Restores the complete SQL dump into the temporary database.
5. **Deep Data Cross-Check**:
   - Compares row counts across all 17 critical tables against the live database.
   - Verifies 24 PostgreSQL Row-Level Security (RLS) policies are active and enforced.
   - Verifies security triggers (`trg_prevent_audit_log_mutation`, `trg_validate_dispatch_shipment_quantity`).
   - Verifies WORM immutability by testing a rejected UPDATE attempt against `audit_logs`.
   - Executes representative cross-table application queries against restored relations.
6. **Zero-Trace Teardown**: Completely drops the temporary database and deletes temporary backup dump files without touching the live production database.

---

## 3. Production Backup Procedures

### Daily Full Logical Backup
```bash
pg_dump -h $PGHOST -p $PGPORT -U qa_admin -d qa_management \
  --format=custom --compress=9 --file=/var/backups/qa/qa_prod_$(date +%Y%m%d_%H%M%S).dump
```

### Point-In-Time Recovery (PITR) & Continuous Archiving
Configure `postgresql.conf`:
```ini
wal_level = replica
archive_mode = on
archive_command = 'test ! -f /mnt/wal_archive/%f && cp %p /mnt/wal_archive/%f'
archive_timeout = 300
```

---

## 4. Production Recovery Procedure

To restore from a backup into an isolated staging instance or emergency production standby:

### Step 1: Create Clean Target Database
```bash
psql -h $PGHOST -p $PGPORT -U qa_admin -d postgres -c "CREATE DATABASE qa_management_recovery WITH ENCODING 'UTF8';"
```

### Step 2: Restore from Dump
```bash
pg_restore -h $PGHOST -p $PGPORT -U qa_admin -d qa_management_recovery /var/backups/qa/qa_prod_latest.dump
```

### Step 3: Run Integrity & RLS Validation
```bash
psql -h $PGHOST -p $PGPORT -U qa_admin -d qa_management_recovery -c "
  SELECT c.relname, c.relrowsecurity 
  FROM pg_class c 
  JOIN pg_namespace n ON n.oid = c.relnamespace 
  WHERE n.nspname = 'public' AND c.relrowsecurity = true;
"
```

### Step 4: Point Application Traffic to Recovered Database
Update `DATABASE_APP_URL` and `DATABASE_ADMIN_URL` in environment secrets and restart application instances.
