'use client';

import React, { useState, useEffect, useRef } from 'react';

type MechanismKey = 'http' | 'query' | 'insert' | 'lock';

interface Metrics {
  cpuPercent: number;
  ramPercent: number;
  usedMemMB: number;
  totalMemMB: number;
  loadAvg: number;
  cpuCores: number;
  pgStats: {
    active: number;
    waiting: number;
    idle: number;
    total: number;
    pendingLocks: number;
  };
}

/**
 * Dashboard principal de control y monitoreo en tiempo real.
 * Permite iniciar/detener individualmente los 4 mecanismos de estrés requeridos
 * (HTTP Flood, Query Flood, Insert Flood y Lock Contention), configurar parámetros
 * de carga y observar en tiempo real el impacto en CPU, RAM y PostgreSQL.
 */
export default function StressDashboard() {
  const [concurrency, setConcurrency] = useState<number>(12);
  const [batchSize, setBatchSize] = useState<number>(300);
  const [durationSec, setDurationSec] = useState<number>(300);
  const [httpIntensity, setHttpIntensity] = useState<number>(30);
  const [lockHoldSeconds, setLockHoldSeconds] = useState<number>(1.5);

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
    cpuCores: 0,
    pgStats: { active: 0, waiting: 0, idle: 0, total: 0, pendingLocks: 0 },
  });

  const activeRefs = useRef<Record<MechanismKey, boolean>>({
    http: false,
    query: false,
    insert: false,
    lock: false,
  });

  const paramsRef = useRef({ batchSize, httpIntensity, lockHoldSeconds });
  useEffect(() => {
    paramsRef.current = { batchSize, httpIntensity, lockHoldSeconds };
  }, [batchSize, httpIntensity, lockHoldSeconds]);

  useEffect(() => {
    let mounted = true;
    const poll = async () => {
      try {
        const res = await fetch('/api/metrics');
        if (res.ok && mounted) {
          const data = await res.json();
          setMetrics(data);
        }
      } catch {
        // Ignora errores transitorios durante picos extremos de saturación.
      }
    };
    poll();
    const timer = setInterval(poll, 1500);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, []);

  const stopMechanism = (key: MechanismKey) => {
    activeRefs.current[key] = false;
    setRunning((prev) => ({ ...prev, [key]: false }));
  };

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
        const currentParams = paramsRef.current;
        try {
          const res = await fetch(endpoints[key], {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              batchSize: currentParams.batchSize,
              intensity: currentParams.httpIntensity,
              holdSeconds: currentParams.lockHoldSeconds,
            }),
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
      if (activeRefs.current[key] && Date.now() >= endTime) {
        stopMechanism(key);
      }
    };

    const workersCount = key === 'lock' ? Math.min(concurrency, 12) : concurrency;
    for (let i = 0; i < workersCount; i++) {
      worker();
    }
  };

  const startSimultaneousPreset = () => {
    startMechanism('http');
    startMechanism('query');
  };

  const stopAll = () => {
    (['http', 'query', 'insert', 'lock'] as MechanismKey[]).forEach(stopMechanism);
  };

  const cards: { key: MechanismKey; title: string; desc: string; target: string; observable: string }[] = [
    {
      key: 'http',
      title: '1. HTTP Flood',
      desc: 'Inundación de peticiones concurrentes con hash PBKDF2-SHA512 síncrono.',
      target: 'Satura Event Loop / CPU de Node.js',
      observable: 'htop: proceso node | docker stats: mp_nextjs CPU%',
    },
    {
      key: 'query',
      title: '2. Query Flood',
      desc: 'Consultas SELECT masivas con JOIN, GROUP BY, md5() y ORDER BY.',
      target: 'Satura CPU de PostgreSQL',
      observable: "htop: workers postgres | pg_stat_activity: state='active'",
    },
    {
      key: 'insert',
      title: '3. Insert Flood',
      desc: 'Escritura masiva por lotes (Batch INSERT) con payloads de >512 bytes.',
      target: 'Satura I/O de disco y WAL de PostgreSQL',
      observable: 'iostat -xz: %iowait | docker stats: Block I/O',
    },
    {
      key: 'lock',
      title: '4. Lock Contention',
      desc: 'Transacciones concurrentes con SELECT ... FOR UPDATE y pg_sleep().',
      target: 'Genera bloqueos (lock wait) entre transacciones',
      observable: 'pg_stat_activity: Lock | pg_locks: granted=false',
    },
  ];

  return (
    <main style={{ maxWidth: '1180px', margin: '0 auto', padding: '24px' }}>
      <header
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '12px',
          justifyContent: 'space-between',
          alignItems: 'center',
          borderBottom: '1px solid #334155',
          paddingBottom: '16px',
          marginBottom: '24px',
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: '1.6rem', color: '#38bdf8' }}>
            Servidor Bajo Estrés — Control Panel
          </h1>
          <p style={{ margin: '4px 0 0', color: '#94a3b8', fontSize: '0.9rem' }}>
            Universidad del Valle (Sede Tuluá) • Sistemas Operativos • Jose Miguel Herrera &amp; Emerson Cuaran
          </p>
        </div>
        <div style={{ display: 'flex', gap: '10px' }}>
          <button
            onClick={startSimultaneousPreset}
            style={{
              backgroundColor: '#d97706',
              color: 'white',
              border: 'none',
              padding: '10px 16px',
              borderRadius: '8px',
              fontWeight: 'bold',
              cursor: 'pointer',
            }}
          >
            HTTP + Query (Actividad 2)
          </button>
          <button
            onClick={stopAll}
            style={{
              backgroundColor: '#ef4444',
              color: 'white',
              border: 'none',
              padding: '10px 18px',
              borderRadius: '8px',
              fontWeight: 'bold',
              cursor: 'pointer',
            }}
          >
            DETENER TODO
          </button>
        </div>
      </header>

      <section
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: '16px',
          marginBottom: '24px',
        }}
      >
        <div style={{ backgroundColor: '#1e293b', padding: '16px', borderRadius: '10px', border: '1px solid #334155' }}>
          <div style={{ color: '#94a3b8', fontSize: '0.85rem' }}>CPU Uso Real (Sistema)</div>
          <div style={{ fontSize: '1.8rem', fontWeight: 'bold', color: metrics.cpuPercent > 75 ? '#f87171' : '#34d399' }}>
            {metrics.cpuPercent}%
          </div>
          <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
            Load Avg (1m): {metrics.loadAvg} / {metrics.cpuCores || '-'} cores
          </div>
        </div>

        <div style={{ backgroundColor: '#1e293b', padding: '16px', borderRadius: '10px', border: '1px solid #334155' }}>
          <div style={{ color: '#94a3b8', fontSize: '0.85rem' }}>Memoria RAM Sistema</div>
          <div style={{ fontSize: '1.8rem', fontWeight: 'bold', color: metrics.ramPercent > 80 ? '#f87171' : '#38bdf8' }}>
            {metrics.ramPercent}%
          </div>
          <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
            {metrics.usedMemMB} / {metrics.totalMemMB} MB
          </div>
        </div>

        <div style={{ backgroundColor: '#1e293b', padding: '16px', borderRadius: '10px', border: '1px solid #334155' }}>
          <div style={{ color: '#94a3b8', fontSize: '0.85rem' }}>PostgreSQL Conexiones</div>
          <div style={{ fontSize: '1.8rem', fontWeight: 'bold', color: '#fbbf24' }}>
            {metrics.pgStats.active}{' '}
            <span style={{ fontSize: '1rem', color: '#94a3b8' }}>/ {metrics.pgStats.total}</span>
          </div>
          <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
            Activas ({metrics.pgStats.idle} idle)
          </div>
        </div>

        <div style={{ backgroundColor: '#1e293b', padding: '16px', borderRadius: '10px', border: '1px solid #334155' }}>
          <div style={{ color: '#94a3b8', fontSize: '0.85rem' }}>Bloqueos (Lock Wait)</div>
          <div
            style={{
              fontSize: '1.8rem',
              fontWeight: 'bold',
              color: metrics.pgStats.waiting > 0 ? '#ef4444' : '#a78bfa',
            }}
          >
            {metrics.pgStats.waiting}
          </div>
          <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
            pg_locks pendientes: {metrics.pgStats.pendingLocks}
          </div>
        </div>
      </section>

      <section
        style={{
          backgroundColor: '#1e293b',
          padding: '16px',
          borderRadius: '10px',
          border: '1px solid #334155',
          marginBottom: '24px',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: '20px',
        }}
      >
        <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span style={{ fontSize: '0.85rem', color: '#cbd5e1' }}>
            Conexiones Concurrentes: <strong>{concurrency}</strong>
          </span>
          <input
            type="range"
            min={1}
            max={40}
            value={concurrency}
            onChange={(e) => setConcurrency(Number(e.target.value))}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span style={{ fontSize: '0.85rem', color: '#cbd5e1' }}>
            Tamaño de Lote (Insert): <strong>{batchSize} filas</strong>
          </span>
          <input
            type="range"
            min={50}
            max={1500}
            step={50}
            value={batchSize}
            onChange={(e) => setBatchSize(Number(e.target.value))}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span style={{ fontSize: '0.85rem', color: '#cbd5e1' }}>
            Duración Máxima: <strong>{durationSec} seg</strong>
          </span>
          <input
            type="range"
            min={15}
            max={600}
            step={15}
            value={durationSec}
            onChange={(e) => setDurationSec(Number(e.target.value))}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span style={{ fontSize: '0.85rem', color: '#cbd5e1' }}>
            Intensidad PBKDF2 (HTTP): <strong>{httpIntensity}</strong>
          </span>
          <input
            type="range"
            min={5}
            max={120}
            step={5}
            value={httpIntensity}
            onChange={(e) => setHttpIntensity(Number(e.target.value))}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span style={{ fontSize: '0.85rem', color: '#cbd5e1' }}>
            Retención Lock: <strong>{lockHoldSeconds}s</strong>
          </span>
          <input
            type="range"
            min={0.5}
            max={4.0}
            step={0.5}
            value={lockHoldSeconds}
            onChange={(e) => setLockHoldSeconds(Number(e.target.value))}
          />
        </label>
      </section>

      <section
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
          gap: '16px',
          marginBottom: '24px',
        }}
      >
        {cards.map((c) => {
          const isRunning = running[c.key];
          const st = stats[c.key];
          return (
            <div
              key={c.key}
              style={{
                backgroundColor: '#1e293b',
                padding: '18px',
                borderRadius: '10px',
                border: isRunning ? '1px solid #f59e0b' : '1px solid #334155',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
              }}
            >
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3 style={{ margin: 0, fontSize: '1.1rem', color: '#f1f5f9' }}>{c.title}</h3>
                  <span
                    style={{
                      fontSize: '0.75rem',
                      padding: '2px 8px',
                      borderRadius: '999px',
                      backgroundColor: isRunning ? '#78350f' : '#334155',
                      color: isRunning ? '#fcd34d' : '#94a3b8',
                    }}
                  >
                    {isRunning ? 'ACTIVO' : 'INACTIVO'}
                  </span>
                </div>
                <p style={{ fontSize: '0.85rem', color: '#94a3b8', marginTop: '8px' }}>{c.desc}</p>
                <p style={{ fontSize: '0.8rem', color: '#38bdf8', margin: '6px 0 4px' }}>Objetivo: {c.target}</p>
                <p style={{ fontSize: '0.75rem', color: '#64748b', margin: '0 0 14px' }}>{c.observable}</p>
              </div>

              <div>
                <div
                  style={{
                    backgroundColor: '#0f172a',
                    padding: '10px',
                    borderRadius: '6px',
                    fontSize: '0.8rem',
                    marginBottom: '12px',
                    display: 'flex',
                    justifyContent: 'space-between',
                  }}
                >
                  <span>
                    Peticiones: <strong>{st.sent}</strong>
                  </span>
                  <span>
                    Latencia: <strong>{st.avgLatency} ms</strong>
                  </span>
                  <span>
                    Err:{' '}
                    <strong style={{ color: st.errors > 0 ? '#f87171' : '#94a3b8' }}>
                      {st.errors}
                    </strong>
                  </span>
                </div>

                {!isRunning ? (
                  <button
                    onClick={() => startMechanism(c.key)}
                    style={{
                      width: '100%',
                      padding: '10px',
                      backgroundColor: '#2563eb',
                      color: 'white',
                      border: 'none',
                      borderRadius: '6px',
                      fontWeight: 'bold',
                      cursor: 'pointer',
                    }}
                  >
                    Iniciar Carga
                  </button>
                ) : (
                  <button
                    onClick={() => stopMechanism(c.key)}
                    style={{
                      width: '100%',
                      padding: '10px',
                      backgroundColor: '#dc2626',
                      color: 'white',
                      border: 'none',
                      borderRadius: '6px',
                      fontWeight: 'bold',
                      cursor: 'pointer',
                    }}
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
