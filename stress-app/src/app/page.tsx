'use client';

import React, { useState, useEffect, useRef } from 'react';

type MechanismKey = 'http' | 'query' | 'insert' | 'lock';

interface Metrics {
  cpuPercent: number;
  ramPercent: number;
  usedMemMB: number;
  totalMemMB: number;
  loadAvg: number;
  pgStats: { active: number; waiting: number; total: number };
}

export default function StressDashboard() {
  const [concurrency, setConcurrency] = useState<number>(12);
  const [batchSize, setBatchSize] = useState<number>(300);
  const [durationSec, setDurationSec] = useState<number>(120);

  const [running, setRunning] = useState<Record<MechanismKey, boolean>>({
    http: false,
    query: false,
    insert: false,
    lock: false,
  });

  const [stats, setStats] = useState<Record<MechanismKey, { sent: number; errors: number; avgLatency: number }>>({
    http: { sent: 0, errors: 0, avgLatency: 0 },
    query: { sent: 0, errors: 0, avgLatency: 0 },
    insert: { sent: 0, errors: 0, avgLatency: 0 },
    lock: { sent: 0, errors: 0, avgLatency: 0 },
  });

  const [metrics, setMetrics] = useState<Metrics>({
    cpuPercent: 0,
    ramPercent: 0,
    usedMemMB: 0,
    totalMemMB: 0,
    loadAvg: 0,
    pgStats: { active: 0, waiting: 0, total: 0 },
  });

  const activeRefs = useRef<Record<MechanismKey, boolean>>({
    http: false,
    query: false,
    insert: false,
    lock: false,
  });

  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const res = await fetch('/api/metrics');
        if (res.ok) {
          const data = await res.json();
          setMetrics(data);
        }
      } catch {}
    }, 1500);
    return () => clearInterval(timer);
  }, []);

  const startMechanism = (key: MechanismKey) => {
    if (activeRefs.current[key]) return;
    activeRefs.current[key] = true;
    setRunning((prev) => ({ ...prev, [key]: true }));
    setStats((prev) => ({ ...prev, [key]: { sent: 0, errors: 0, avgLatency: 0 } }));

    const endTime = Date.now() + durationSec * 1000;

    const endpoints: Record<MechanismKey, string> = {
      http: '/api/stress/http-flood',
      query: '/api/stress/query-flood',
      insert: '/api/stress/insert-flood',
      lock: '/api/stress/lock-contention',
    };

    const worker = async () => {
      while (activeRefs.current[key] && Date.now() < endTime) {
        const t0 = performance.now();
        try {
          const res = await fetch(endpoints[key], {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ batchSize, intensity: 30, holdSeconds: 1.5 }),
          });
          const lat = Math.round(performance.now() - t0);
          setStats((prev) => {
            const cur = prev[key];
            const nextSent = cur.sent + 1;
            const nextAvg = Math.round((cur.avgLatency * cur.sent + lat) / nextSent);
            return {
              ...prev,
              [key]: { sent: nextSent, errors: res.ok ? cur.errors : cur.errors + 1, avgLatency: nextAvg },
            };
          });
        } catch {
          setStats((prev) => ({
            ...prev,
            [key]: { ...prev[key], errors: prev[key].errors + 1 },
          }));
        }
      }
      if (Date.now() >= endTime) {
        stopMechanism(key);
      }
    };

    const workersCount = key === 'lock' ? Math.min(concurrency, 10) : concurrency;
    for (let i = 0; i < workersCount; i++) {
      worker();
    }
  };

  const stopMechanism = (key: MechanismKey) => {
    activeRefs.current[key] = false;
    setRunning((prev) => ({ ...prev, [key]: false }));
  };

  const stopAll = () => {
    (['http', 'query', 'insert', 'lock'] as MechanismKey[]).forEach(stopMechanism);
  };

  const cards: { key: MechanismKey; title: string; desc: string; target: string }[] = [
    { key: 'http', title: '1. HTTP Flood', desc: 'Inundación de peticiones concurrentes con hash PBKDF2 intensivo.', target: 'Satura Event Loop / CPU de Node.js' },
    { key: 'query', title: '2. Query Flood', desc: 'Consultas SELECT masivas con JOIN, GROUP BY y agregaciones pesadas.', target: 'Satura CPU de PostgreSQL' },
    { key: 'insert', title: '3. Insert Flood', desc: 'Escritura masiva por lotes (Batch INSERT) con cadenas de 512 bytes.', target: 'Satura I/O de disco y WAL' },
    { key: 'lock', title: '4. Lock Contention', desc: 'Transacciones concurrentes con SELECT ... FOR UPDATE y pg_sleep.', target: 'Genera bloqueos (lock wait) en pg_locks' },
  ];

  return (
    <main style={{ maxWidth: '1150px', margin: '0 auto', padding: '24px' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #334155', paddingBottom: '16px', marginBottom: '24px' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '1.6rem', color: '#38bdf8' }}>Servidor Bajo Estrés — Control Panel</h1>
          <p style={{ margin: '4px 0 0', color: '#94a3b8', fontSize: '0.9rem' }}>
            Universidad del Valle (Sede Tuluá) • Sistemas Operativos • Jose Miguel Herrera & Emerson Cuaran
          </p>
        </div>
        <button
          onClick={stopAll}
          style={{ backgroundColor: '#ef4444', color: 'white', border: 'none', padding: '10px 18px', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}
        >
          DETENER TODO
        </button>
      </header>

      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '24px' }}>
        <div style={{ backgroundColor: '#1e293b', padding: '16px', borderRadius: '10px', border: '1px solid #334155' }}>
          <div style={{ color: '#94a3b8', fontSize: '0.85rem' }}>CPU Load (Contenedor)</div>
          <div style={{ fontSize: '1.8rem', fontWeight: 'bold', color: metrics.cpuPercent > 75 ? '#f87171' : '#34d399' }}>{metrics.cpuPercent}%</div>
          <div style={{ fontSize: '0.8rem', color: '#64748b' }}>Load Avg (1m): {metrics.loadAvg}</div>
        </div>

        <div style={{ backgroundColor: '#1e293b', padding: '16px', borderRadius: '10px', border: '1px solid #334155' }}>
          <div style={{ color: '#94a3b8', fontSize: '0.85rem' }}>Memoria RAM Sistema</div>
          <div style={{ fontSize: '1.8rem', fontWeight: 'bold', color: metrics.ramPercent > 80 ? '#f87171' : '#38bdf8' }}>{metrics.ramPercent}%</div>
          <div style={{ fontSize: '0.8rem', color: '#64748b' }}>{metrics.usedMemMB} / {metrics.totalMemMB} MB</div>
        </div>

        <div style={{ backgroundColor: '#1e293b', padding: '16px', borderRadius: '10px', border: '1px solid #334155' }}>
          <div style={{ color: '#94a3b8', fontSize: '0.85rem' }}>PostgreSQL Activas</div>
          <div style={{ fontSize: '1.8rem', fontWeight: 'bold', color: '#fbbf24' }}>{metrics.pgStats.active} <span style={{ fontSize: '1rem', color: '#94a3b8' }}>/ {metrics.pgStats.total}</span></div>
          <div style={{ fontSize: '0.8rem', color: '#64748b' }}>Consultas en ejecución</div>
        </div>

        <div style={{ backgroundColor: '#1e293b', padding: '16px', borderRadius: '10px', border: '1px solid #334155' }}>
          <div style={{ color: '#94a3b8', fontSize: '0.85rem' }}>Bloqueos (Lock Wait)</div>
          <div style={{ fontSize: '1.8rem', fontWeight: 'bold', color: metrics.pgStats.waiting > 0 ? '#ef4444' : '#a78bfa' }}>{metrics.pgStats.waiting}</div>
          <div style={{ fontSize: '0.8rem', color: '#64748b' }}>Transacciones en espera</div>
        </div>
      </section>

      <section style={{ backgroundColor: '#1e293b', padding: '16px', borderRadius: '10px', border: '1px solid #334155', marginBottom: '24px', display: 'flex', flexWrap: 'wrap', gap: '24px' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: 1, minWidth: '180px' }}>
          <span style={{ fontSize: '0.85rem', color: '#cbd5e1' }}>Conexiones Concurrentes: <strong>{concurrency}</strong></span>
          <input type="range" min={1} max={40} value={concurrency} onChange={(e) => setConcurrency(Number(e.target.value))} />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: 1, minWidth: '180px' }}>
          <span style={{ fontSize: '0.85rem', color: '#cbd5e1' }}>Tamaño de Lote (Batch INSERT): <strong>{batchSize} filas</strong></span>
          <input type="range" min={50} max={1500} step={50} value={batchSize} onChange={(e) => setBatchSize(Number(e.target.value))} />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: 1, minWidth: '180px' }}>
          <span style={{ fontSize: '0.85rem', color: '#cbd5e1' }}>Duración Máxima: <strong>{durationSec} seg</strong></span>
          <input type="range" min={15} max={600} step={15} value={durationSec} onChange={(e) => setDurationSec(Number(e.target.value))} />
        </label>
      </section>

      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '16px' }}>
        {cards.map((c) => {
          const isRunning = running[c.key];
          const st = stats[c.key];
          return (
            <div key={c.key} style={{ backgroundColor: '#1e293b', padding: '18px', borderRadius: '10px', border: isRunning ? '1px solid #f59e0b' : '1px solid #334155', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3 style={{ margin: 0, fontSize: '1.1rem', color: '#f1f5f9' }}>{c.title}</h3>
                  <span style={{ fontSize: '0.75rem', padding: '2px 8px', borderRadius: '999px', backgroundColor: isRunning ? '#78350f' : '#334155', color: isRunning ? '#fcd34d' : '#94a3b8' }}>
                    {isRunning ? 'ACTIVO' : 'INACTIVO'}
                  </span>
                </div>
                <p style={{ fontSize: '0.85rem', color: '#94a3b8', marginTop: '8px' }}>{c.desc}</p>
                <p style={{ fontSize: '0.8rem', color: '#38bdf8', margin: '6px 0 14px' }}>Objetivo: {c.target}</p>
              </div>

              <div>
                <div style={{ backgroundColor: '#0f172a', padding: '10px', borderRadius: '6px', fontSize: '0.8rem', marginBottom: '12px', display: 'flex', justifyContent: 'space-between' }}>
                  <span>Peticiones: <strong>{st.sent}</strong></span>
                  <span>Latencia: <strong>{st.avgLatency} ms</strong></span>
                  <span>Err: <strong style={{ color: st.errors > 0 ? '#f87171' : '#94a3b8' }}>{st.errors}</strong></span>
                </div>

                {!isRunning ? (
                  <button
                    onClick={() => startMechanism(c.key)}
                    style={{ width: '100%', padding: '10px', backgroundColor: '#2563eb', color: 'white', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}
                  >
                    Iniciar Carga
                  </button>
                ) : (
                  <button
                    onClick={() => stopMechanism(c.key)}
                    style={{ width: '100%', padding: '10px', backgroundColor: '#dc2626', color: 'white', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}
                  >
                    Detener Carga
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </section>
    </main>
  );
}
