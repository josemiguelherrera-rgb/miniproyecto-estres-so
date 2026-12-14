# Servidor de Aplicaciones Bajo Estrés — Mini-proyecto Sistemas Operativos

**Universidad del Valle — Sede Tuluá**  
**Programa:** Ingeniería de Sistemas  
**Asignatura:** Sistemas Operativos (2026-2)  
**Docente:** Julian Enrique Castro Segura

### Integrantes del Grupo
* **Emerson Erney Cuarán Lagos** — Código `2559806`
* **Jose Miguel Herrera Murillo** — Código `2559971`

---

## 1. Entregables del Proyecto y Estructura del Repositorio

| Entregable | Descripción | Ubicación en el Repositorio |
| :--- | :--- | :--- |
| **E1 (20 %)** | Aplicación web de estrés (`Next.js 14` + `PostgreSQL 16`) y documentación | [`stress-app/`](./stress-app/) y [`README.md`](./README.md) |
| **E2 (30 %)** | Video de sustentación en YouTube (≥ 10 min, ambos integrantes) | *(Pendiente de publicación — enlace aquí al subirlo)* |
| **E3 (20 %)** | Repositorio Git publicado con entorno reproducible y entregables | Raíz del repositorio ([`docker-compose.yml`](./docker-compose.yml), [`jupyter/`](./jupyter/), [`notebooks/`](./notebooks/)) |
| **E4 (15 %)** | Artículo técnico en formato IEEE (doble columna, ≥ 4 págs.) | [`docs/InformeServidorBajoEstres.pdf`](./docs/InformeServidorBajoEstres.pdf) |
| **E5 (15 %)** | Informe detallado de evidencias en formato IEEE + registros `.txt` | [`docs/EvidenciasMonitoreo.pdf`](./docs/EvidenciasMonitoreo.pdf), [`evidencias/`](./evidencias/) y [`vmstat_estres.txt`](./vmstat_estres.txt) |

---

## 2. Descripción General

Aplicación web y entorno multi-contenedor diseñado para **generar, observar y analizar condiciones reales de saturación de recursos** (CPU, memoria RAM, I/O de disco y bloqueos en base de datos) sobre Linux.

El sistema combina dos fuentes de estrés concurrentes:
1. **Aplicación Web de Estrés (`stress-app`):** Construida en **Next.js 14 (App Router) + TypeScript** y conectada a **PostgreSQL 16** mediante el driver nativo `pg`. Incluye un panel de control tipo NOC en tiempo real para ejecutar cuatro mecanismos configurables de sobrecarga.
2. **Entrenamiento de Modelo de IA (`notebooks/training_ai_model.ipynb`):** Notebook original suministrado por el docente para **JupyterLab con PyTorch**, que entrena una red neuronal convolucional profunda sobre imágenes sintéticas de alta resolución, generando consumo intensivo de CPU y RAM durante el *backpropagation*.
   > **Nota metodológica:** El archivo [`notebooks/training_ai_model.ipynb`](./notebooks/training_ai_model.ipynb) se conserva íntegro respecto a la arquitectura original entregada por el docente (`AdaptiveAvgPool2d((32, 32))`, ~1,09 mil millones de parámetros, con `IMG_SIZE = 1500` y `BATCH_SIZE = 1` según la guía de RAM disponible). Para sostener múltiples *batches* reproducibles en el protocolo automatizado ([`scripts/ejecutar_pruebas_reales.py`](./scripts/ejecutar_pruebas_reales.py)) sobre CPU en 15,3 GiB de RAM sin disparar OOM inmediato, se empleó una variante calibrada del mismo modelo con `AdaptiveAvgPool2d((16, 16))` (285,6 millones de parámetros, 1,14 GiB en pesos) y `num_workers = 1`.

---

## 3. Arquitectura del Entorno (Docker Compose)

Todos los servicios operan aislados en contenedores dentro de la red interna `mp_network`:

| Servicio | Contenedor | Imagen / Build | Puerto Host | Función |
| :--- | :--- | :--- | :---: | :--- |
| **nextjs** | `mp_nextjs` | `./stress-app` (Next.js 14 + TS) | `3000` | Dashboard NOC y endpoints API generadores de carga. |
| **postgres** | `mp_postgres` | `postgres:16` | `5432` *(o `5433` vía override)* | Base de datos relacional con volumen persistente `mp_pgdata`. |
| **pgadmin** | `mp_pgadmin` | `dpage/pgadmin4` | `5050` *(o `5051` vía override)* | Administración web y diagnóstico (`pg_stat_activity`, `pg_locks`). |
| **jupyter** | `mp_jupyter` | `./jupyter` (`jupyter/base-notebook` + PyTorch CPU) | `8888` | JupyterLab con PyTorch CPU, `numpy`, `matplotlib`, `psutil` y `shm_size: 1gb`. |

---

## 4. Requisitos Previos e Instalación

### 4.1 Herramientas en el Host Linux
* Docker Engine y Docker Compose v2.
* Herramientas de monitoreo del SO (`htop`, `vmstat`, `iostat`, `watch`):
  * **Arch Linux:** `sudo pacman -S htop sysstat procps-ng`
  * **Ubuntu / Debian:** `sudo apt install htop sysstat procps`

### 4.2 Clonar y Configurar Variables de Entorno
```bash
git clone https://github.com/josemiguelherrera-rgb/miniproyecto-estres-so.git
cd miniproyecto-estres-so
```

El archivo `.env` incluido contiene credenciales de laboratorio de demostración:
```env
POSTGRES_USER=admin
POSTGRES_PASSWORD=secretpassword
POSTGRES_DB=estres_db
POSTGRES_PORT=5432

PGADMIN_DEFAULT_EMAIL=admin@example.com
PGADMIN_DEFAULT_PASSWORD=adminpassword
PGADMIN_PORT=5050

JUPYTER_PORT=8888
JUPYTER_TOKEN=estres2026

NEXT_PORT=3000
```
> **Nota sobre colisión de puertos:** Si ya tienes PostgreSQL (`5432`) o pgAdmin (`5050`) instalados localmente, crea un archivo `docker-compose.override.yml` (ya ignorado en `.gitignore`) para mapearlos a `5433` y `5051` sin modificar `.env` ni alterar la comunicación interna (`postgres:5432`).

### 4.3 Construir y Levantar los Contenedores
```bash
docker compose up -d --build
```

Verifica el estado de los contenedores, red y recursos del host:
```bash
docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
docker network ls
free -h && nproc && df -h /
```

### 4.4 Accesos Web
* **Dashboard de Estrés (Next.js 14):** `http://localhost:3000`
* **JupyterLab:** `http://localhost:8888` (Token: `estres2026`)
* **pgAdmin 4:** `http://localhost:5050` (o `5051` con override) — Correo: `admin@example.com` / Clave: `adminpassword` (Host BD interno: `postgres`, puerto `5432`).

---

## 5. Mecanismos de Estrés Implementados (`stress-app`)

La aplicación inicializa automáticamente las tablas `stress_items`, `stress_logs` (3.000 registros iniciales) y `stress_locks` mediante [`ensureSchema()`](./stress-app/src/lib/db.ts), protegida con una promesa *singleton* contra condiciones de carrera.

| Mecanismo | Endpoint | Algoritmo / Comportamiento | Recurso Saturado | Métrica Observable |
| :--- | :--- | :--- | :--- | :--- |
| **HTTP Flood** | `POST /api/stress/http-flood` | Ejecuta rondas síncronas configurables de `crypto.pbkdf2Sync` (SHA-512) por petición concurrente. | Event loop y CPU de Node.js (`mp_nextjs`). | CPU% del proceso `node` en `htop` y `docker stats`; aumento de latencia HTTP. |
| **Query Flood** | `POST /api/stress/query-flood` | Ejecuta `SELECT` con `JOIN` entre `stress_items` y `stress_logs`, `GROUP BY`, `md5()` y `ORDER BY`. | CPU de los workers de PostgreSQL (`mp_postgres`). | CPU% de `postgres` en `htop`; filas `state = 'active'` en `pg_stat_activity`. |
| **Insert Flood** | `POST /api/stress/insert-flood` | Inserta lotes configurables (`generate_series`) con payloads >512 bytes en `stress_items`. | I/O de disco y Write-Ahead Log (WAL). | `%iowait` en `iostat -xz`; escritura de bloque en `docker stats` y `bo` en `vmstat`. |
| **Lock Contention** | `POST /api/stress/lock-contention` | Transacciones concurrentes (`BEGIN ... SELECT FOR UPDATE ... pg_sleep() ... UPDATE ... COMMIT`) sobre `stress_locks (id = 1)`. | Concurrencia transaccional en PostgreSQL. | `wait_event_type = 'Lock'` en `pg_stat_activity` y filas `granted = false` en `pg_locks`. |

Además, `GET /api/metrics` es consultado cada **1,2 s** desde el panel web y reporta CPU% real (por delta de ticks en `os.cpus()`), Load Average (1 min), RAM usada/total (calculada a partir de `MemAvailable` en `/proc/meminfo` en Linux) y conteo de conexiones activas y bloqueos pendientes en PostgreSQL.

---

## 6. Ejecución Simultánea (Actividad 2) y Monitoreo

### 6.1 Ajuste del Notebook según RAM Disponible
En `notebooks/training_ai_model.ipynb` (celda 2), ajusta `IMG_SIZE` antes de ejecutar:
* **8 GB de RAM disponible:** `IMG_SIZE = 1500`, `BATCH_SIZE = 1`
* **12 GB de RAM disponible:** `IMG_SIZE = 2000`, `BATCH_SIZE = 1`
* **16 GB o más:** `IMG_SIZE = 2500` o superior

### 6.2 Comandos de Monitoreo en Terminales Paralelas
```bash
# Terminal 1: Árbol de procesos filtrado por docker (F5 para árbol, F4 → docker)
htop -d 5

# Terminal 2: Consumo por contenedor en tiempo real
watch -n1 'docker stats --no-stream'

# Terminal 3: Registro de memoria virtual, swap y CPU (60 muestras cada 2 s = 2 min)
vmstat -t 2 60 > vmstat_estres.txt

# Terminal 4: Monitoreo extendido de I/O de disco
iostat -xz 2 30 > iostat_estres.txt
```

### 6.3 Consultas de Diagnóstico en PostgreSQL (`psql` o pgAdmin)
```sql
-- Conexiones activas agrupadas por estado
SELECT state, count(*) FROM pg_stat_activity GROUP BY state;

-- Queries de larga duración en ejecución
SELECT pid, now() - query_start AS duration, state, wait_event_type, left(query, 80)
FROM pg_stat_activity WHERE state != 'idle' ORDER BY duration DESC;

-- Bloqueos activos no concedidos
SELECT pid, relation::regclass, mode, granted
FROM pg_locks WHERE NOT granted;

-- Acción de recuperación: cancelar queries activas > 30s
SELECT pg_cancel_backend(pid) FROM pg_stat_activity
WHERE state = 'active' AND query_start < now() - interval '30 seconds';
```

---

## 7. Decisiones de Gestión y Optimización Aplicadas

Para mitigar la contención cuando coexisten la aplicación web y el entrenamiento de IA:
```bash
# Limitar CPU del contenedor Jupyter a 1 núcleo para proteger Next.js y PostgreSQL (aplicada en el informe)
docker update --cpus 1.0 mp_jupyter

# Opciones complementarias de gestión de procesos y memoria:
renice -n 10 -p <PID_PYTHON>
docker update --memory 3g --memory-swap 4g mp_jupyter
```
Y en el notebook: reducir `num_workers` del `DataLoader` (`0` o `1`) y ajustar `IMG_SIZE` si se observa activación sostenida de swap (`si`/`so > 0` en `vmstat`) o riesgo de *OOM Killer*.
