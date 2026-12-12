import { NextResponse } from 'next/server';
import { pool, ensureSchema } from '@/lib/db';

/**
 * POST /api/stress/insert-flood
 * Mecanismo 3 — Insert Flood (Saturación de I/O de disco y WAL de PostgreSQL).
 *
 * Realiza inserciones masivas por lotes (`batch INSERT` mediante `generate_series`)
 * con cadenas aleatorias de más de 512 bytes en `stress_items`. Esto fuerza escritura
 * intensiva en el Write-Ahead Log (WAL) y vaciado de páginas sucias hacia disco,
 * generando incremento en `%iowait` (`iostat`) y escritura en bloque (`docker stats`).
 */
export async function POST(req: Request) {
  const start = performance.now();
  try {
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
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error en Insert Flood';
    return NextResponse.json({ ok: false, mechanism: 'INSERT_FLOOD', error: message }, { status: 500 });
  }
}
