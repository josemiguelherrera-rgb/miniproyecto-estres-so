import { NextResponse } from 'next/server';
import { pool, ensureSchema } from '@/lib/db';

/**
 * POST /api/stress/lock-contention
 * Mecanismo 4 — Lock Contention (Bloqueos entre transacciones concurrentes).
 *
 * Inicia una transacción explícita (`BEGIN`), adquiere un bloqueo exclusivo a nivel
 * de fila sobre `stress_locks (id = 1)` con `SELECT ... FOR UPDATE` y retiene el lock
 * mediante `pg_sleep(holdSeconds)` antes de actualizar y hacer `COMMIT`.
 * Las transacciones competidoras quedan en espera (`wait_event_type = 'Lock'` en
 * `pg_stat_activity` y filas con `granted = false` en `pg_locks`).
 */
export async function POST(req: Request) {
  const start = performance.now();
  try {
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
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    const latencyMs = Math.round((performance.now() - start) * 100) / 100;
    return NextResponse.json({
      ok: true,
      mechanism: 'LOCK_CONTENTION',
      holdSeconds,
      latencyMs,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error en Lock Contention';
    return NextResponse.json({ ok: false, mechanism: 'LOCK_CONTENTION', error: message }, { status: 500 });
  }
}
