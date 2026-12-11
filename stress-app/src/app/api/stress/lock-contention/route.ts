import { NextResponse } from 'next/server';
import { pool, ensureSchema } from '@/lib/db';

export async function POST(req: Request) {
  const start = performance.now();
  await ensureSchema();
  const body = await req.json().catch(() => ({}));
  const holdSeconds = Math.min(Math.max(Number(body.holdSeconds) || 1.5, 0.2), 5);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT * FROM stress_locks WHERE id = 1 FOR UPDATE');
    await client.query('SELECT pg_sleep($1)', [holdSeconds]);
    await client.query('UPDATE stress_locks SET counter = counter + 1, updated_at = NOW() WHERE id = 1');
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  const latencyMs = Math.round((performance.now() - start) * 100) / 100;
  return NextResponse.json({
    ok: true,
    mechanism: 'LOCK_CONTENTION',
    latencyMs,
  });
}
