# Guion de Sustentación en Video (≥ 10 minutos)

**Requisitos obligatorios del PDF (Sección 8 / E2 — 30%):**
* Duración mínima: **10 minutos** (subido a YouTube).
* **Deben presentarse y participar todos los integrantes** del grupo (Jose Miguel Herrera Murillo y Emerson Erney Cuaran Lagos).
* Narración técnica clara explicando la cadena causal: **Acción ejecutada → Proceso afectado → Recurso saturado → Métrica observable → Decisión de gestión**.

---

## Estructura de las 8 Escenas Mínimas

### Escena 1 — Presentación del grupo y del mini-proyecto (~1:00 min)
* **Quién habla:** Ambos integrantes (cámara/voz o presentación inicial).
* **Contenido:**
  * Nombre de cada integrante, programa (Ingeniería de Sistemas, Univalle Sede Tuluá) y asignatura (Sistemas Operativos).
  * Objetivo del proyecto: simular un servidor multicapa bajo estrés combinando inyección web/BD (Next.js 14 + PostgreSQL 16) y entrenamiento de red neuronal convolucional en PyTorch (JupyterLab), para diagnosticar cuellos de botella en Linux y aplicar optimizaciones.

### Escena 2 — Estado inicial del sistema / Baseline (~1:00 min)
* **Qué mostrar en pantalla:**
  * Terminal 1: `docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'` y `docker network ls`.
  * Terminal 2: `htop` (en vista árbol `F5`, filtrado por `docker` con `F4`).
  * Terminal 3: `watch -n1 'docker stats --no-stream'` y `free -h && nproc`.
* **Qué explicar:** CPU en reposo, Load Average bajo, memoria RAM disponible antes de iniciar cargas y que los 4 contenedores (`mp_nextjs`, `mp_postgres`, `mp_pgadmin`, `mp_jupyter`) comparten los recursos físicos del host Linux.

### Escena 3 — Activación de la Actividad 1: solo aplicación web (~2:00 min)
* **Qué mostrar en pantalla:** Dashboard en `http://localhost:3000` junto a las terminales de monitoreo y pgAdmin/psql.
* **Demostración por separado de los 4 mecanismos:**
  1. **HTTP Flood:** activar brevemente y mostrar el aumento de CPU% del proceso `node` y latencia. Detener.
  2. **Query Flood:** activar y mostrar los workers de `postgres` activos en `htop` y `SELECT state, count(*) FROM pg_stat_activity GROUP BY state;`. Detener.
  3. **Insert Flood:** activar y mostrar el incremento de escritura (`Block I/O` en `docker stats` y `%iowait` / `wkB/s` en `iostat -xz 2`). Detener.
  4. **Lock Contention:** activar y mostrar el contador de *Lock Wait* subiendo en el dashboard y en PostgreSQL con `SELECT pid, relation::regclass, mode, granted FROM pg_locks WHERE NOT granted;`. Detener.

### Escena 4 — Análisis técnico en `htop` (~1:00 min)
* **Qué explicar:**
  * Identificar explícitamente el PID/proceso causante (`node` vs `postgres`), la métrica afectada (`CPU%`, `load average`, `iowait`, `lock wait`) y cómo se correlaciona cada carga con su efecto en el SO.

### Escena 5 — Activación de la Actividad 2: solo notebook de IA (~1:30 min)
* **Qué mostrar en pantalla:** JupyterLab en `http://localhost:8888` (`training_ai_model.ipynb`), junto a `htop` y `docker stats`.
* **Qué explicar:**
  * Celda 1 (detección de CPU/RAM dentro del contenedor), Celda 2 (`IMG_SIZE` ajustado según RAM), Celda 3 (construcción de la CNN pesada) y Celda 4 (loop de entrenamiento con `loss.backward()`).
  * Mostrar en `htop` el proceso `python3` consumiendo múltiples núcleos (>90%–200% CPU) y el crecimiento sostenido de RAM.

### Escena 6 — Ejecución simultánea: App Web + Entrenamiento IA (~2:00 min)
* **Qué mostrar en pantalla:**
  * Activar desde el dashboard **HTTP Flood + Query Flood** (botón `HTTP + Query (Actividad 2)`).
  * Ejecutar en paralelo las celdas 3 y 4 de `training_ai_model.ipynb` sin pausas.
  * Mostrar simultáneamente: `htop`, `docker stats`, `vmstat 2`, dashboard web y consulta a `pg_stat_activity`.
* **Qué narrar:**
  * Contención real entre `node`, `postgres` y `python3` por los mismos núcleos de CPU y RAM.
  * Subida del `load average` por encima del número de núcleos lógicos (`12`), aumento de latencia en el dashboard web y mayor tiempo por batch en el entrenamiento.

### Escena 7 — Aplicación de decisión de optimización y observación del resultado (~1:00 min)
* **Qué ejecutar en vivo:**
  ```bash
  # Limitar CPUs asignadas al contenedor Jupyter o reducir prioridad del proceso python3
  docker update --cpus 1.0 mp_jupyter
  # y/o renice -n 10 -p <PID_PYTHON>
  ```
* **Qué demostrar:** En `docker stats` y `htop`, `mp_jupyter` queda acotado a ~100% (1 core), liberando CPU para `mp_nextjs` y `mp_postgres` y reduciendo la latencia de la aplicación web.

### Escena 8 — Estado de recuperación (~0:45 min)
* **Qué hacer en vivo:**
  1. Pulsar **DETENER TODO** en el dashboard web.
  2. Interrumpir el kernel en JupyterLab (botón cuadrado **Stop Kernel**, antes de cerrar la pestaña).
  3. Mostrar `htop`, `docker stats` y `vmstat` volviendo a valores de reposo/baseline y concluir con las lecciones aprendidas.
