import { NextResponse } from 'next/server';
import { pool, ensureSchema } from '@/lib/db';

/**
 * POST /api/stress/query-flood
 * Mecanismo 2 — Query Flood (Saturación de CPU de PostgreSQL).
 *
 * Lanza consultas analíticas pesadas con `JOIN` entre `stress_items` y `stress_logs`,
 * agregaciones (`COUNT`, `AVG`, `SUM`), cálculo de `md5()` por fila y ordenamiento
 * (`ORDER BY`). Al ejecutarse concurrentemente, múltiples procesos worker de `postgres`
 * pasan a estado `active` en `pg_stat_activity`, consumiendo CPU de forma intensiva.
 */
export async function POST() {
  const start = performance.now();
  try {
    await ensureSchema();

    const res = await pool.query(`
      SELECT
        i.category,
        COUNT(*) AS total_items,
        AVG(i.amount) AS avg_amount,
        SUM(LENGTH(i.payload) + LENGTH(l.details)) AS total_bytes,
        MAX(md5(i.payload || l.details)) AS checksum
      FROM stress_items i
      JOIN stress_logs l ON i.id = l.item_id
      GROUP BY i.category
      ORDER BY total_bytes DESC;
    `);

    const latencyMs = Math.round((performance.now() - start) * 100) / 100;
    return NextResponse.json({
      ok: true,
      mechanism: 'QUERY_FLOOD',
      rowsAnalyzed: res.rowCount,
      latencyMs,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error en Query Flood';
    return NextResponse.json({ ok: false, mechanism: 'QUERY_FLOOD', error: message }, { status: 500 });
  }
}
