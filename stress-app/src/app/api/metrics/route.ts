import { NextResponse } from 'next/server';
import fs from 'fs';
import os from 'os';
import { pool, ensureSchema } from '@/lib/db';

export const dynamic = 'force-dynamic';

interface CpuTimesSnapshot {
  idle: number;
  total: number;
}

const globalForCpu = global as unknown as { lastCpuSnapshot?: CpuTimesSnapshot };

/**
 * Calcula el porcentaje real de CPU del host/contenedor comparando los ticks
 * acumulados de `os.cpus()` entre la lectura anterior y la actual.
 * Evita depender únicamente de `loadavg(1m)`, que reacciona con retraso ante ráfagas cortas.
 */
function sampleCpuPercent(): number {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;

  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total +=
      cpu.times.user +
      cpu.times.nice +
      cpu.times.sys +
      cpu.times.idle +
      cpu.times.irq;
  }

  const prev = globalForCpu.lastCpuSnapshot;
  globalForCpu.lastCpuSnapshot = { idle, total };

  if (!prev || total <= prev.total) {
    const loadAvg = os.loadavg()[0];
    return Math.min(Math.round((loadAvg / Math.max(cpus.length, 1)) * 1000) / 10, 100);
  }

  const deltaTotal = total - prev.total;
  const deltaIdle = idle - prev.idle;
  const usage = ((deltaTotal - deltaIdle) / deltaTotal) * 100;
  return Math.max(0, Math.min(Math.round(usage * 10) / 10, 100));
}

/**
 * Lee `MemAvailable` desde `/proc/meminfo` en Linux para reflejar con precisión la memoria
 * realmente disponible (descontando caché de páginas recuperable). Si no está disponible,
 * recurre a `os.freemem()`.
 */
function getAvailableMemoryBytes(): number {
  try {
    const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
    const match = meminfo.match(/^MemAvailable:\s+(\d+)\s+kB$/m);
    if (match) {
      return Number(match[1]) * 1024;
    }
  } catch {
    // Entornos sin /proc/meminfo usan el fallback estándar de Node.js.
  }
  return os.freemem();
}

/**
 * GET /api/metrics
 * Expone métricas en tiempo real para el dashboard:
 * - Uso de CPU% instantáneo y Load Average (1 min).
 * - Memoria RAM usada/total (basada en `MemAvailable` en Linux) y porcentaje.
 * - Estado de conexiones en `pg_stat_activity` (activas, en espera de lock, inactivas)
 *   y conteo de bloqueos pendientes en `pg_locks`.
 */
export async function GET() {
  const totalMem = os.totalmem();
  const availMem = getAvailableMemoryBytes();
  const usedMem = Math.max(0, totalMem - availMem);
  const ramPercent = Math.round((usedMem / totalMem) * 1000) / 10;

  const loadAvg = os.loadavg()[0];
  const cpuPercent = sampleCpuPercent();

  let pgStats = { active: 0, waiting: 0, idle: 0, total: 0, pendingLocks: 0 };
  try {
    await ensureSchema();
    const res = await pool.query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE state = 'active')::int AS active,
        COUNT(*) FILTER (WHERE state = 'idle')::int AS idle,
        COUNT(*) FILTER (WHERE wait_event_type = 'Lock')::int AS waiting,
        (SELECT COUNT(*)::int FROM pg_locks WHERE NOT granted) AS "pendingLocks"
      FROM pg_stat_activity
      WHERE datname = current_database();
    `);
    pgStats = res.rows[0];
  } catch {
    // Mantiene la respuesta del endpoint aunque PostgreSQL esté saturado temporalmente.
  }

  return NextResponse.json({
    cpuPercent,
    ramPercent,
    usedMemMB: Math.round(usedMem / 1024 / 1024),
    totalMemMB: Math.round(totalMem / 1024 / 1024),
    loadAvg: Math.round(loadAvg * 100) / 100,
    cpuCores: os.cpus().length,
    pgStats,
  });
}
