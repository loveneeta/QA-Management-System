import { NextResponse } from "next/server";
import { appPool } from "@/db";

export async function GET() {
  const start = Date.now();
  try {
    const res = await appPool.query("SELECT 1 as alive, current_database() as db, version() as pg_version;");
    const latencyMs = Date.now() - start;

    return NextResponse.json({
      status: "ready",
      database: {
        status: "connected",
        database: res.rows[0].db,
        latencyMs,
        pool: {
          total: appPool.totalCount,
          idle: appPool.idleCount,
          waiting: appPool.waitingCount,
        },
      },
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        status: "unready",
        database: {
          status: "disconnected",
          error: error.message,
        },
        timestamp: new Date().toISOString(),
      },
      { status: 503 }
    );
  }
}
