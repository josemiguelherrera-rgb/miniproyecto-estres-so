import { NextResponse } from 'next/server';
import crypto from 'crypto';

export async function POST(req: Request) {
  const start = performance.now();
  const body = await req.json().catch(() => ({}));
  const iterations = Math.min(Number(body.intensity) || 25, 200);

  let hash = 'seed-stress-univalle';
  for (let i = 0; i < iterations; i++) {
    hash = crypto.pbkdf2Sync(hash, 'salt-so', 500, 64, 'sha512').toString('hex');
  }

  const latencyMs = Math.round((performance.now() - start) * 100) / 100;
  return NextResponse.json({
    ok: true,
    mechanism: 'HTTP_FLOOD',
    latencyMs,
    digestSample: hash.slice(0, 16),
  });
}
