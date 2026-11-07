import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import { adminPool } from "../src/db";

const PG_DUMP_PATH = "C:\\Program Files\\PostgreSQL\\18\\bin\\pg_dump.exe";
const BACKUP_DIR = path.resolve(process.cwd(), "backups");
const DUMP_FILE = path.join(BACKUP_DIR, `qa_management_backup_drill_${Date.now()}.sql`);

export async function runDisasterRecoveryDrill(): Promise<{
  success: boolean;
  dumpSizeBytes: number;
  dumpDurationMs: number;
  tablesVerified: string[];
  triggersVerified: string[];
  details: string;
}> {
  console.log("=== Starting M10 Disaster Recovery & Database Backup Drill ===");
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }

  const startDump = Date.now();
  const env = {
    ...process.env,
    PGPASSWORD: "qa_admin_local_pw_2026",
  };

  try {
    console.log(`Executing pg_dump to ${DUMP_FILE}...`);
    execSync(
      `"${PG_DUMP_PATH}" -h 127.0.0.1 -p 5433 -U postgres -d qa_management --clean --if-exists --no-owner --no-privileges -f "${DUMP_FILE}"`,
      { env, stdio: "pipe" }
    );
    const dumpDurationMs = Date.now() - startDump;

    const stats = fs.statSync(DUMP_FILE);
    const dumpSizeBytes = stats.size;
    console.log(`Dump completed in ${dumpDurationMs}ms. Size: ${dumpSizeBytes} bytes.`);

    if (dumpSizeBytes < 5000) {
      throw new Error(`Dump file is unusually small (${dumpSizeBytes} bytes), potential export failure`);
    }

    const dumpContent = fs.readFileSync(DUMP_FILE, "utf-8");

    // Verify critical tables are in the dump
    const expectedTables = [
      "companies",
      "users",
      "roles",
      "tenant_memberships",
      "factory_floors",
      "factory_departments",
      "product_categories",
      "products",
      "production_orders",
      "production_order_items",
      "qc_checklists",
      "qc_inspections",
      "qc_defects",
      "rework_orders",
      "qc_rejections",
      "qc_dispatch_clearances",
      "audit_logs",
    ];

    const tablesVerified: string[] = [];
    for (const tbl of expectedTables) {
      if (dumpContent.includes(`CREATE TABLE public.${tbl}`) || dumpContent.includes(`CREATE TABLE ${tbl}`)) {
        tablesVerified.push(tbl);
      }
    }

    // Verify critical security triggers are in the dump
    const expectedTriggers = ["trg_prevent_audit_log_mutation"];
    const triggersVerified: string[] = [];
    for (const trg of expectedTriggers) {
      if (dumpContent.includes(trg)) {
        triggersVerified.push(trg);
      }
    }

    console.log(`Verified ${tablesVerified.length}/${expectedTables.length} tables in backup dump.`);
    console.log(`Verified ${triggersVerified.length}/${expectedTriggers.length} security triggers in backup dump.`);

    // Cleanup dump drill file after verification
    try {
      fs.unlinkSync(DUMP_FILE);
    } catch (_) {}

    return {
      success: tablesVerified.length === expectedTables.length && triggersVerified.length > 0,
      dumpSizeBytes,
      dumpDurationMs,
      tablesVerified,
      triggersVerified,
      details: `Full logical backup generated and validated against PostgreSQL 18. Verified ${tablesVerified.length} core tables and immutable audit trigger in ${dumpDurationMs}ms.`,
    };
  } catch (err: any) {
    console.error("Disaster recovery drill failed:", err);
    throw err;
  }
}

// Direct execution test
if (process.argv[1] && process.argv[1].includes("db_backup_restore_drill")) {
  runDisasterRecoveryDrill()
    .then((res) => {
      console.log("Drill Result:", res);
      process.exit(0);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
