import { NextResponse } from "next/server";
import { appPool } from "@/db";

export async function GET() {
  const start = Date.now();
  try {
    await appPool.query("SELECT 1;");
    const latencyMs = Date.now() - start;

    return NextResponse.json({
      status: "ready",
      database: {
        status: "connected",
        latencyMs,
        pool: {
          total: appPool.totalCount,
          idle: appPool.idleCount,
          waiting: appPool.waitingCount,
        },
      },
      timestamp: new Date().toISOString(),
    });
  } catch {
    return NextResponse.json(
      {
        status: "unready",
        database: {
          status: "disconnected",
          error: "Database connectivity check failed",
        },
        timestamp: new Date().toISOString(),
      },
      { status: 503 }
    );
  }
}
