import { NextResponse } from 'next/server';
import crypto from 'crypto';

/**
 * POST /api/stress/http-flood
 * Mecanismo 1 — HTTP Flood (Saturación del Event Loop y CPU de Node.js).
 *
 * Ejecuta derivación de claves criptográficas PBKDF2-SHA512 de forma síncrona
 * (`crypto.pbkdf2Sync`) en el hilo principal del event loop de Node.js.
 * Al recibir múltiples peticiones concurrentes desde el dashboard, el event loop
 * queda bloqueado por cómputo intensivo de CPU, elevando el CPU% del proceso `node`
 * en `htop` y la latencia HTTP observable.
 */
export async function POST(req: Request) {
  const start = performance.now();
  try {
    const body = await req.json().catch(() => ({}));
    const iterations = Math.min(Math.max(Number(body.intensity) || 25, 1), 200);

    let hash = 'seed-stress-univalle';
    for (let i = 0; i < iterations; i++) {
      hash = crypto.pbkdf2Sync(hash, 'salt-so', 500, 64, 'sha512').toString('hex');
    }

    const latencyMs = Math.round((performance.now() - start) * 100) / 100;
    return NextResponse.json({
      ok: true,
      mechanism: 'HTTP_FLOOD',
      iterations,
      latencyMs,
      digestSample: hash.slice(0, 16),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error en HTTP Flood';
    return NextResponse.json({ ok: false, mechanism: 'HTTP_FLOOD', error: message }, { status: 500 });
  }
}
