#!/usr/bin/env bash
# Script de recolección automática de evidencias de monitoreo (.txt) para el entregable E5.
# Uso: ./scripts/recolectar_monitoreo.sh <escenario> [duracion_muestras]
# Ejemplos:
#   ./scripts/recolectar_monitoreo.sh baseline 10
#   ./scripts/recolectar_monitoreo.sh estres_web 30
#   ./scripts/recolectar_monitoreo.sh estres_simultaneo 60
#   ./scripts/recolectar_monitoreo.sh optimizacion 30
#   ./scripts/recolectar_monitoreo.sh recuperacion 30

set -euo pipefail

ESCENARIO="${1:-}"
MUESTRAS="${2:-30}"

if [[ -z "$ESCENARIO" ]]; then
  echo "Uso: $0 <baseline|estres_web|estres_ia|estres_simultaneo|optimizacion|recuperacion> [muestras_2s]"
  exit 1
fi

OUT_DIR="$(cd "$(dirname "$0")/.." && pwd)/evidencias/${ESCENARIO}"
mkdir -p "$OUT_DIR"

echo "=== Recolectando evidencias para escenario: $ESCENARIO ($MUESTRAS muestras cada 2s) ==="
echo "Inicio: $(date '+%Y-%m-%d %H:%M:%S')" | tee "$OUT_DIR/timestamps.txt"

# Snapshot inicial de docker stats y PostgreSQL (mismo esquema de nombres que evidencias/)
docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}' > "$OUT_DIR/docker_ps_${ESCENARIO}.txt"

docker exec mp_postgres psql -U admin -d estres_db -c "SELECT state, count(*) FROM pg_stat_activity GROUP BY state;" > "$OUT_DIR/pg_stat_activity_${ESCENARIO}.txt" 2>&1 || true
docker exec mp_postgres psql -U admin -d estres_db -c "SELECT pid, now() - query_start AS duration, state, wait_event_type, left(query, 80) FROM pg_stat_activity WHERE state != 'idle' ORDER BY duration DESC;" >> "$OUT_DIR/pg_stat_activity_${ESCENARIO}.txt" 2>&1 || true
docker exec mp_postgres psql -U admin -d estres_db -c "SELECT pid, relation::regclass, mode, granted FROM pg_locks WHERE NOT granted;" > "$OUT_DIR/pg_locks_${ESCENARIO}.txt" 2>&1 || true

# Captura en paralelo de vmstat (y iostat si está disponible)
vmstat -t 2 "$MUESTRAS" > "$OUT_DIR/vmstat_${ESCENARIO}.txt" &
PID_VM=$!

if command -v iostat >/dev/null 2>&1; then
  iostat -xz 2 "$MUESTRAS" > "$OUT_DIR/iostat_${ESCENARIO}.txt" &
  PID_IO=$!
else
  echo "AVISO: iostat no está instalado (instalar paquete sysstat en Arch: sudo pacman -S sysstat)" > "$OUT_DIR/iostat_${ESCENARIO}.txt"
  PID_IO=""
fi

# Muestreo periódico de docker stats cada 5 segundos mientras corre vmstat
: > "$OUT_DIR/docker_stats_${ESCENARIO}.txt"
ITERS=$(( (MUESTRAS * 2) / 5 ))
[[ "$ITERS" -lt 1 ]] && ITERS=1
for ((i=1; i<=ITERS; i++)); do
  echo "--- Muestra $i ($(date '+%H:%M:%S')) ---" >> "$OUT_DIR/docker_stats_${ESCENARIO}.txt"
  docker stats --no-stream >> "$OUT_DIR/docker_stats_${ESCENARIO}.txt"
  sleep 5
done

wait "$PID_VM" || true
[[ -n "$PID_IO" ]] && wait "$PID_IO" || true

echo "Fin: $(date '+%Y-%m-%d %H:%M:%S')" | tee -a "$OUT_DIR/timestamps.txt"
echo "Archivos guardados en: $OUT_DIR"
ls -lh "$OUT_DIR"
