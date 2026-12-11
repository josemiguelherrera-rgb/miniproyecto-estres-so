import { NextResponse } from 'next/server';
import os from 'os';
import { pool, ensureSchema } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const ramPercent = Math.round((usedMem / totalMem) * 1000) / 10;

  const loadAvg = os.loadavg()[0];
  const cpuCount = os.cpus().length;
  const cpuPercent = Math.min(Math.round((loadAvg / cpuCount) * 1000) / 10, 100);

  let pgStats = { active: 0, waiting: 0, total: 0 };
  try {
    await ensureSchema();
    const res = await pool.query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE state = 'active')::int AS active,
        COUNT(*) FILTER (WHERE wait_event_type = 'Lock')::int AS waiting
      FROM pg_stat_activity
      WHERE datname = current_database();
    `);
    pgStats = res.rows[0];
  } catch {}

  return NextResponse.json({
    cpuPercent,
    ramPercent,
    usedMemMB: Math.round(usedMem / 1024 / 1024),
    totalMemMB: Math.round(totalMem / 1024 / 1024),
    loadAvg: Math.round(loadAvg * 100) / 100,
    pgStats,
  });
}
