import { NextResponse } from 'next/server';
import { pool, ensureSchema } from '@/lib/db';

export async function POST(req: Request) {
  const start = performance.now();
  await ensureSchema();
  const body = await req.json().catch(() => ({}));
  const batchSize = Math.min(Math.max(Number(body.batchSize) || 200, 10), 2000);

  await pool.query(
    `
    INSERT INTO stress_items (category, payload, amount)
    SELECT
      'batch_' || (g % 20),
      md5(random()::text) || repeat('W', 512),
      (random() * 5000)::numeric(10,2)
    FROM generate_series(1, $1) AS g;
  `,
    [batchSize]
  );

  const latencyMs = Math.round((performance.now() - start) * 100) / 100;
  return NextResponse.json({
    ok: true,
    mechanism: 'INSERT_FLOOD',
    insertedRows: batchSize,
    latencyMs,
  });
}
