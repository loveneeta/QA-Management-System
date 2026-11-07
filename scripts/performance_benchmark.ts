import { appPool, adminPool, withTenantContext } from "../src/db";

export interface LatencyMetric {
  endpoint: string;
  samples: number;
  minMs: number;
  maxMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  avgMs: number;
  passedBudget: boolean;
  budgetP95Ms: number;
}

export interface BenchmarkReport {
  timestamp: string;
  concurrencyLevel: number;
  totalRequests: number;
  durationMs: number;
  overallThroughputRps: number;
  metrics: LatencyMetric[];
  poolHygiene: {
    total: number;
    idle: number;
    waiting: number;
    exhaustionOccurred: boolean;
  };
  passedAllBudgets: boolean;
}

function calculatePercentiles(latencies: number[]): { p50: number; p95: number; p99: number; avg: number; min: number; max: number } {
  const sorted = [...latencies].sort((a, b) => a - b);
  const len = sorted.length;
  const p50 = sorted[Math.floor(len * 0.5)] || 0;
  const p95 = sorted[Math.floor(len * 0.95)] || 0;
  const p99 = sorted[Math.floor(len * 0.99)] || 0;
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const avg = Math.round((sum / len) * 100) / 100;
  const min = sorted[0] || 0;
  const max = sorted[len - 1] || 0;

  return { p50, p95, p99, avg, min, max };
}

export async function runPerformanceBenchmark(iterations = 30, concurrency = 5): Promise<BenchmarkReport> {
  console.log(`=== Running Performance & Latency Benchmark (${iterations} samples, concurrency ${concurrency}) ===`);

  // Ensure tenant exists with super admin context
  const client = await adminPool.connect();
  let tenantId: string;
  let userId: string;
  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");
    const tRes = await client.query("SELECT id FROM companies WHERE code = 'NOBLE' LIMIT 1");
    tenantId = tRes.rows[0]?.id;
    if (!tenantId) {
      // Fallback to first available company
      const fRes = await client.query("SELECT id FROM companies LIMIT 1");
      tenantId = fRes.rows[0]?.id;
    }

    const uRes = await client.query("SELECT id FROM users WHERE email = 'manager@noblecrafts.com' LIMIT 1");
    userId = uRes.rows[0]?.id;
    if (!userId) {
      const fuRes = await client.query("SELECT id FROM users LIMIT 1");
      userId = fuRes.rows[0]?.id;
    }
    await client.query("COMMIT;");
  } finally {
    client.release();
  }

  if (!tenantId) {
    throw new Error("No tenant found for benchmarking");
  }

  // Warm-up query across concurrency level so pool connections are primed
  await Promise.all(Array.from({ length: concurrency }).map(() => appPool.query("SELECT 1;")));

  const results: Record<string, number[]> = {
    "db_ping (SELECT 1)": [],
    "dashboard_aggregation": [],
    "inspections_list_filtered": [],
    "dispatch_clearances": [],
  };

  const startAll = Date.now();
  let maxWaitingCount = 0;

  // Run batched concurrent requests
  for (let i = 0; i < iterations; i += concurrency) {
    const batch = Array.from({ length: Math.min(concurrency, iterations - i) });

    await Promise.all(
      batch.map(async () => {
        // 1. SELECT 1 Ping
        const t1 = performance.now();
        await appPool.query("SELECT 1;");
        results["db_ping (SELECT 1)"].push(Math.round(performance.now() - t1));

        // 2. Dashboard Aggregation (Multi-Stage Metrics)
        const t2 = performance.now();
        await withTenantContext({ tenantId, userId }, async (client) => {
          await client.query(`
            SELECT 
              stage,
              COUNT(*)::int as total_inspections,
              SUM(inspected_quantity)::int as pieces_checked,
              SUM(accepted_quantity)::int as pieces_accepted,
              SUM(rework_quantity)::int as pieces_rework,
              SUM(rejected_quantity)::int as pieces_rejected
            FROM qc_inspections
            WHERE tenant_id = $1
            GROUP BY stage
          `, [tenantId]);

          await client.query(`
            SELECT 
              qd.defect_category,
              COUNT(*)::int as defect_count
            FROM qc_defects qd
            JOIN qc_inspections qi ON qi.id = qd.inspection_id
            WHERE qd.tenant_id = $1
            GROUP BY qd.defect_category
            ORDER BY defect_count DESC
            LIMIT 5
          `, [tenantId]);
        });
        results["dashboard_aggregation"].push(Math.round(performance.now() - t2));

        // Track waiting connections
        if (appPool.waitingCount > maxWaitingCount) {
          maxWaitingCount = appPool.waitingCount;
        }

        // 3. Inspections List Filtered
        const t3 = performance.now();
        await withTenantContext({ tenantId, userId }, async (client) => {
          await client.query(`
            SELECT qi.id, qi.stage, qi.status, qi.inspected_quantity, qi.accepted_quantity, p.sku
            FROM qc_inspections qi
            LEFT JOIN products p ON p.id = qi.product_id
            WHERE qi.tenant_id = $1
            ORDER BY qi.created_at DESC
            LIMIT 20
          `, [tenantId]);
        });
        results["inspections_list_filtered"].push(Math.round(performance.now() - t3));

        // 4. Dispatch Clearances
        const t4 = performance.now();
        await withTenantContext({ tenantId, userId }, async (client) => {
          await client.query(`
            SELECT qdc.id, qdc.clearance_number, qdc.status, qdc.cleared_quantity, qdc.dispatched_quantity
            FROM qc_dispatch_clearances qdc
            WHERE qdc.tenant_id = $1
            ORDER BY qdc.cleared_at DESC
            LIMIT 10
          `, [tenantId]);
        });
        results["dispatch_clearances"].push(Math.round(performance.now() - t4));
      })
    );
  }

  const totalDuration = Date.now() - startAll;
  const totalRequests = iterations * 4;
  const overallThroughputRps = Math.round((totalRequests / (totalDuration / 1000)) * 100) / 100;

  // Budgets: DB ping < 150ms, Dashboard < 300ms, Inspections < 200ms, Dispatch < 150ms
  const budgets: Record<string, number> = {
    "db_ping (SELECT 1)": 150,
    "dashboard_aggregation": 300,
    "inspections_list_filtered": 200,
    "dispatch_clearances": 150,
  };

  const metrics: LatencyMetric[] = Object.entries(results).map(([endpoint, lats]) => {
    const stats = calculatePercentiles(lats);
    const budgetP95Ms = budgets[endpoint] || 250;
    return {
      endpoint,
      samples: lats.length,
      minMs: stats.min,
      maxMs: stats.max,
      p50Ms: stats.p50,
      p95Ms: stats.p95,
      p99Ms: stats.p99,
      avgMs: stats.avg,
      passedBudget: stats.p95 <= budgetP95Ms,
      budgetP95Ms,
    };
  });

  const passedAllBudgets = metrics.every((m) => m.passedBudget) && maxWaitingCount === 0;

  return {
    timestamp: new Date().toISOString(),
    concurrencyLevel: concurrency,
    totalRequests,
    durationMs: totalDuration,
    overallThroughputRps,
    metrics,
    poolHygiene: {
      total: appPool.totalCount,
      idle: appPool.idleCount,
      waiting: maxWaitingCount,
      exhaustionOccurred: maxWaitingCount > 5,
    },
    passedAllBudgets,
  };
}

// Direct CLI test
if (process.argv[1] && process.argv[1].includes("performance_benchmark")) {
  runPerformanceBenchmark(40, 5)
    .then((rep) => {
      console.log("\n=== Performance Benchmark Summary ===");
      console.table(
        rep.metrics.map((m) => ({
          Endpoint: m.endpoint,
          "p50 (ms)": m.p50Ms,
          "p95 (ms)": m.p95Ms,
          "p99 (ms)": m.p99Ms,
          "Avg (ms)": m.avgMs,
          "Budget p95": m.budgetP95Ms,
          Passed: m.passedBudget ? "YES" : "NO",
        }))
      );
      console.log(`Overall Throughput: ${rep.overallThroughputRps} req/s`);
      console.log(`Pool Waiting: ${rep.poolHygiene.waiting} (Exhaustion: ${rep.poolHygiene.exhaustionOccurred})`);
      console.log(`All Budgets Met: ${rep.passedAllBudgets ? "PASS" : "FAIL"}`);
      process.exit(rep.passedAllBudgets ? 0 : 1);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
