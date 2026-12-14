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

  const [history, setHistory] = useState<{ cpu: number; ram: number }[]>(
    Array.from({ length: 30 }, () => ({ cpu: 0, ram: 0 }))
  );

  const activeRefs = useRef<Record<MechanismKey, boolean>>({
    http: false,
    query: false,
    insert: false,
    lock: false,
  });

  const anyRunning = Object.values(running).some(Boolean);

  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const res = await fetch('/api/metrics');
        if (res.ok) {
          const data: Metrics = await res.json();
          setMetrics(data);
          setHistory((prev) => [...prev.slice(1), { cpu: data.cpuPercent, ram: data.ramPercent }]);
        }
      } catch {}
    }, 1200);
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
      if (Date.now() >= endTime) stopMechanism(key);
    };

    const workersCount = key === 'lock' ? Math.min(concurrency, 10) : concurrency;
    for (let i = 0; i < workersCount; i++) worker();
  };

  const stopMechanism = (key: MechanismKey) => {
    activeRefs.current[key] = false;
    setRunning((prev) => ({ ...prev, [key]: false }));
  };

  const startAll = () => {
    (['http', 'query', 'insert', 'lock'] as MechanismKey[]).forEach(startMechanism);
  };

  const stopAll = () => {
    (['http', 'query', 'insert', 'lock'] as MechanismKey[]).forEach(stopMechanism);
  };

  // Construir puntos SVG para gráfica en vivo
  const buildPolyline = (values: number[]) =>
    values
      .map((val, idx) => {
        const x = (idx / (values.length - 1)) * 100;
        const y = 100 - Math.min(Math.max(val, 0), 100);
        return `${x},${y}`;
      })
      .join(' ');

  const cards: {
    key: MechanismKey;
    badge: string;
    title: string;
    desc: string;
    target: string;
    accent: string;
  }[] = [
    {
      key: 'http',
      badge: 'CPU / EVENT LOOP',
      title: 'HTTP Flood',
      desc: 'Inundación de peticiones concurrentes con hash criptográfico PBKDF2 intensivo.',
      target: 'Satura hilos y ciclo de eventos de Node.js',
      accent: '#06b6d4',
    },
    {
      key: 'query',
      badge: 'DB READ / CPU',
      title: 'Query Flood',
      desc: 'Consultas SELECT analíticas con JOIN, GROUP BY y cálculos MD5 agregados.',
      target: 'Satura CPU de PostgreSQL 16',
      accent: '#3b82f6',
    },
    {
      key: 'insert',
      badge: 'DISK I/O / WAL',
      title: 'Insert Flood',
      desc: 'Escritura masiva por lotes (Batch INSERT) con cargas útiles de 512 bytes.',
      target: 'Satura I/O de disco y Write-Ahead Log',
      accent: '#10b981',
    },
    {
      key: 'lock',
      badge: 'CONCURRENCY',
      title: 'Lock Contention',
      desc: 'Transacciones simultáneas ejecutando SELECT ... FOR UPDATE con retención.',
      target: 'Provoca bloqueos (lock wait) en pg_locks',
      accent: '#8b5cf6',
    },
  ];

  return (
    <main style={{ maxWidth: '1220px', margin: '0 auto', padding: '28px 20px 48px' }}>
      {/* Header estilo NOC */}
      <header
        className="glass-card"
        style={{
          padding: '20px 24px',
          marginBottom: '22px',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '16px',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
            <span className={`live-dot ${anyRunning ? 'danger' : ''}`} />
            <span
              style={{
                fontSize: '0.75rem',
                fontWeight: 700,
                letterSpacing: '0.08em',
                color: anyRunning ? '#fda4af' : '#67e8f9',
                textTransform: 'uppercase',
              }}
            >
              {anyRunning ? 'Prueba de Estrés en Ejecución' : 'Telemetría Activa • Sistema en Reposo'}
            </span>
          </div>
          <h1
            style={{
              margin: 0,
              fontSize: '1.65rem',
              fontWeight: 800,
              background: 'linear-gradient(90deg, #f8fafc, #38bdf8)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}
          >
            Univalle NOC • Servidor Bajo Estrés
          </h1>
          <p style={{ margin: '4px 0 0', color: '#94a3b8', fontSize: '0.88rem' }}>
            Sistemas Operativos (Sede Tuluá) • Emerson Erney Cuarán Lagos & Jose Miguel Herrera Murillo
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px' }}>
          <button onClick={startAll} className="btn-primary">
            ▶ Lanzar Todos (4x)
          </button>
          <button onClick={stopAll} className="btn-danger">
            ■ Detener Todo
          </button>
        </div>
      </header>

      {/* Tarjetas de KPI + Gráfica en Vivo */}
      <section
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '16px',
          marginBottom: '22px',
        }}
      >
        {/* CPU */}
        <div className="glass-card" style={{ padding: '18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#94a3b8', fontSize: '0.82rem' }}>
            <span>CARGA CPU</span>
            <span>Load {metrics.loadAvg}</span>
          </div>
          <div
            style={{
              fontSize: '2rem',
              fontWeight: 800,
              margin: '6px 0',
              color: metrics.cpuPercent > 75 ? '#f43f5e' : '#10b981',
            }}
          >
            {metrics.cpuPercent}%
          </div>
          <div style={{ height: '6px', background: '#1e293b', borderRadius: '999px', overflow: 'hidden' }}>
            <div
              style={{
                width: `${metrics.cpuPercent}%`,
                height: '100%',
                background: metrics.cpuPercent > 75 ? '#f43f5e' : 'linear-gradient(90deg, #10b981, #06b6d4)',
                transition: 'width 0.4s ease',
              }}
            />
          </div>
        </div>

        {/* RAM */}
        <div className="glass-card" style={{ padding: '18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#94a3b8', fontSize: '0.82rem' }}>
            <span>MEMORIA RAM</span>
            <span>
              {metrics.usedMemMB}/{metrics.totalMemMB} MB
            </span>
          </div>
          <div
            style={{
              fontSize: '2rem',
              fontWeight: 800,
              margin: '6px 0',
              color: metrics.ramPercent > 80 ? '#f43f5e' : '#38bdf8',
            }}
          >
            {metrics.ramPercent}%
          </div>
          <div style={{ height: '6px', background: '#1e293b', borderRadius: '999px', overflow: 'hidden' }}>
            <div
              style={{
                width: `${metrics.ramPercent}%`,
                height: '100%',
                background: metrics.ramPercent > 80 ? '#f43f5e' : 'linear-gradient(90deg, #06b6d4, #3b82f6)',
                transition: 'width 0.4s ease',
              }}
            />
          </div>
        </div>

        {/* PostgreSQL Active */}
        <div className="glass-card" style={{ padding: '18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#94a3b8', fontSize: '0.82rem' }}>
            <span>POSTGRESQL ACTIVAS</span>
            <span>Pool max 60</span>
          </div>
          <div style={{ fontSize: '2rem', fontWeight: 800, margin: '6px 0', color: '#fbbf24' }}>
            {metrics.pgStats.active}{' '}
            <span style={{ fontSize: '1rem', fontWeight: 500, color: '#64748b' }}>/ {metrics.pgStats.total}</span>
          </div>
          <div style={{ fontSize: '0.8rem', color: '#94a3b8' }}>Sesiones ejecutando SQL</div>
        </div>

        {/* Locks */}
        <div className="glass-card" style={{ padding: '18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#94a3b8', fontSize: '0.82rem' }}>
            <span>LOCK CONTENTION</span>
            <span>pg_locks</span>
          </div>
          <div
            style={{
              fontSize: '2rem',
              fontWeight: 800,
              margin: '6px 0',
              color: metrics.pgStats.waiting > 0 ? '#f43f5e' : '#a78bfa',
            }}
          >
            {metrics.pgStats.waiting}
          </div>
          <div style={{ fontSize: '0.8rem', color: '#94a3b8' }}>Transacciones bloqueadas</div>
        </div>
      </section>

      {/* Gráfica SVG en tiempo real */}
      <section className="glass-card" style={{ padding: '18px 22px', marginBottom: '22px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
          <span style={{ fontSize: '0.88rem', fontWeight: 700, color: '#cbd5e1' }}>
            Historial en Tiempo Real (Últimos 35 segundos)
          </span>
          <div style={{ display: 'flex', gap: '16px', fontSize: '0.8rem' }}>
            <span style={{ color: '#10b981' }}>● CPU %</span>
            <span style={{ color: '#38bdf8' }}>● RAM %</span>
          </div>
        </div>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ width: '100%', height: '95px', display: 'block' }}>
          <line x1="0" y1="25" x2="100" y2="25" stroke="rgba(148,163,184,0.1)" strokeWidth="0.5" />
          <line x1="0" y1="50" x2="100" y2="50" stroke="rgba(148,163,184,0.1)" strokeWidth="0.5" />
          <line x1="0" y1="75" x2="100" y2="75" stroke="rgba(148,163,184,0.1)" strokeWidth="0.5" />
          <polyline
            fill="none"
            stroke="#38bdf8"
            strokeWidth="1.6"
            points={buildPolyline(history.map((h) => h.ram))}
          />
          <polyline
            fill="none"
            stroke="#10b981"
            strokeWidth="1.8"
            points={buildPolyline(history.map((h) => h.cpu))}
          />
        </svg>
      </section>

      {/* Controles deslizantes */}
      <section
        className="glass-card"
        style={{
          padding: '18px 22px',
          marginBottom: '22px',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '24px',
        }}
      >
        <label style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
            <span style={{ color: '#94a3b8' }}>Hilos Concurrentes</span>
            <strong style={{ color: '#38bdf8' }}>{concurrency} workers</strong>
          </div>
          <input type="range" min={1} max={40} value={concurrency} onChange={(e) => setConcurrency(Number(e.target.value))} />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
            <span style={{ color: '#94a3b8' }}>Tamaño Batch INSERT</span>
            <strong style={{ color: '#10b981' }}>{batchSize} filas</strong>
          </div>
          <input
            type="range"
            min={50}
            max={1500}
            step={50}
            value={batchSize}
            onChange={(e) => setBatchSize(Number(e.target.value))}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
            <span style={{ color: '#94a3b8' }}>Duración Máxima</span>
            <strong style={{ color: '#fbbf24' }}>{durationSec} seg</strong>
          </div>
          <input
            type="range"
            min={15}
            max={600}
            step={15}
            value={durationSec}
            onChange={(e) => setDurationSec(Number(e.target.value))}
          />
        </label>
      </section>

      {/* Tarjetas de los 4 mecanismos */}
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '18px' }}>
        {cards.map((c) => {
          const isRunning = running[c.key];
          const st = stats[c.key];
          return (
            <div
              key={c.key}
              className={`glass-card ${isRunning ? 'active-attack' : ''}`}
              style={{
                padding: '20px',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                borderTop: `3px solid ${c.accent}`,
              }}
            >
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                  <span
                    style={{
                      fontSize: '0.7rem',
                      fontWeight: 700,
                      letterSpacing: '0.06em',
                      color: c.accent,
                      backgroundColor: 'rgba(15, 23, 42, 0.9)',
                      padding: '3px 8px',
                      borderRadius: '6px',
                      border: `1px solid ${c.accent}44`,
                    }}
                  >
                    {c.badge}
                  </span>
                  <span
                    style={{
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: '999px',
                      backgroundColor: isRunning ? 'rgba(245, 158, 11, 0.2)' : 'rgba(51, 65, 85, 0.5)',
                      color: isRunning ? '#fcd34d' : '#94a3b8',
                    }}
                  >
                    {isRunning ? '● ACTIVO' : 'LISTO'}
                  </span>
                </div>

                <h3 style={{ margin: '0 0 8px', fontSize: '1.18rem', color: '#f8fafc' }}>{c.title}</h3>
                <p style={{ fontSize: '0.85rem', color: '#94a3b8', lineHeight: 1.45, margin: '0 0 10px' }}>{c.desc}</p>
                <p style={{ fontSize: '0.78rem', color: '#cbd5e1', margin: '0 0 16px' }}>
                  <strong>Impacto:</strong> {c.target}
                </p>
              </div>

              <div>
                <div
                  style={{
                    backgroundColor: 'rgba(6, 9, 19, 0.75)',
                    border: '1px solid rgba(148, 163, 184, 0.12)',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    fontSize: '0.8rem',
                    marginBottom: '14px',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    textAlign: 'center',
                  }}
                >
                  <div>
                    <div style={{ color: '#64748b', fontSize: '0.7rem' }}>ENVIADAS</div>
                    <strong style={{ color: '#f8fafc' }}>{st.sent}</strong>
                  </div>
                  <div>
                    <div style={{ color: '#64748b', fontSize: '0.7rem' }}>LATENCIA</div>
                    <strong style={{ color: '#38bdf8' }}>{st.avgLatency} ms</strong>
                  </div>
                  <div>
                    <div style={{ color: '#64748b', fontSize: '0.7rem' }}>ERRORES</div>
                    <strong style={{ color: st.errors > 0 ? '#f43f5e' : '#94a3b8' }}>{st.errors}</strong>
                  </div>
                </div>

                {!isRunning ? (
                  <button onClick={() => startMechanism(c.key)} className="btn-primary" style={{ width: '100%' }}>
                    ▶ Iniciar Carga
                  </button>
                ) : (
                  <button onClick={() => stopMechanism(c.key)} className="btn-danger" style={{ width: '100%' }}>
                    ■ Detener Carga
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
