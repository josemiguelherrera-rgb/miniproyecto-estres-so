import { NextResponse } from 'next/server';
import { pool, ensureSchema } from '@/lib/db';

export async function POST() {
  const start = performance.now();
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
}
