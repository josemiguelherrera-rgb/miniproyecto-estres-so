# 1. Inventario de Archivos de Monitoreo Generados

Este documento reúne las evidencias detalladas correspondientes al entregable E5 del mini-proyecto Servidor de Aplicaciones Bajo Estrés. Para cada escenario se recolectaron archivos de texto plano (.txt) con las salidas reales de vmstat, iostat, docker stats, pg_stat_activity y pg_locks, almacenados en la carpeta evidencias/ del repositorio junto con el registro principal vmstat_estres.txt en la raíz del proyecto.

**Tabla 1**

*Archivos de monitoreo (.txt) generados por escenario en el repositorio*

| Escenario | Carpeta | Archivos incluidos |
| :--- | :--- | :--- |
| Reposo (baseline) | evidencias/baseline/ | vmstat_baseline.txt, iostat_baseline.txt, docker_stats_baseline.txt, pg_stat_activity_baseline.txt, pg_locks_baseline.txt |
| HTTP Flood | evidencias/http_flood/ | vmstat_http_flood.txt, iostat_http_flood.txt, docker_stats_http_flood.txt, pg_stat_activity_http_flood.txt |
| Query Flood | evidencias/query_flood/ | vmstat_query_flood.txt, iostat_query_flood.txt, docker_stats_query_flood.txt, pg_stat_activity_query_flood.txt |
| Insert Flood | evidencias/insert_flood/ | vmstat_insert_flood.txt, iostat_insert_flood.txt, docker_stats_insert_flood.txt, pg_stat_activity_insert_flood.txt |
| Lock Contention | evidencias/lock_contention/ | vmstat_lock_contention.txt, iostat_lock_contention.txt, docker_stats_lock_contention.txt, pg_locks_lock_contention.txt |
| Entrenamiento IA aislado | evidencias/estres_ia/ | vmstat_estres_ia.txt, iostat_estres_ia.txt, docker_stats_estres_ia.txt, pytorch_ia.txt |
| Estrés simultáneo | evidencias/estres_simultaneo/ | vmstat_estres_simultaneo.txt, iostat_estres_simultaneo.txt, docker_stats_estres_simultaneo.txt, pytorch_simultaneo.txt |
| Optimización (--cpus 1.0) | evidencias/optimizacion/ | vmstat_optimizacion.txt, iostat_optimizacion.txt, docker_stats_optimizacion.txt, pytorch_optimizacion.txt |
| Recuperación | evidencias/recuperacion/ | vmstat_recuperacion.txt, iostat_recuperacion.txt, docker_stats_recuperacion.txt, pg_stat_activity_recuperacion.txt |

# 2. Escenario 1: Estado Inicial en Reposo (Baseline)

Antes de activar cualquier carga se validó el estado de los cuatro contenedores activos (mp_nextjs, mp_postgres, mp_pgadmin y mp_jupyter) sobre la red mp_network. En este punto el sistema anfitrión (12 núcleos lógicos y 15 GiB de RAM) registró un uso medio de CPU de 5,6 % (pico de 7,4 %), Load Average de 2,64, memoria RAM al 51,3 %, cero procesos en cola en vmstat (r = 0), cero actividad de swap (si = 0, so = 0) y 90 % de tiempo de CPU ocioso. Todos los contenedores permanecieron en 0,00 % de CPU y PostgreSQL reportó una sola sesión activa sin bloqueos.

**Figura 1**

*Captura de estado inicial (baseline) en htop y docker stats*

(Imagen de: terminal con htop en vista árbol F5 filtrado por docker y terminal con watch -n1 docker stats --no-stream mostrando los 4 contenedores en reposo con 0,00 % de CPU)

**Figura 2**

*Salida inicial de vmstat e iostat en estado de reposo*

(Imagen de: terminal con vmstat -t 2 y iostat -xz 2 en reposo mostrando id cercano al 90 % y sin swap activo)

# 3. Escenario 2: Mecanismos de Estrés de la Aplicación Web (Actividad 1)

## 3.1 HTTP Flood y Query Flood

Al activar HTTP Flood con 12 trabajadores concurrentes y 35 rondas PBKDF2-SHA512, el contenedor mp_nextjs subió a 115,20 % de CPU mientras mp_postgres permaneció en 0,00 %. Se completaron 1.201 peticiones sin errores con latencia promedio de 160,5 ms. Al activar Query Flood con 12 trabajadores, mp_postgres alcanzó 600,31 % de CPU y mp_nextjs 102,75 %, llevando la CPU global al 81,0 % con 7 consultas activas en pg_stat_activity y 43.358 cambios de contexto por segundo en vmstat.

**Figura 3**

*Saturación de procesos node y postgres en htop durante HTTP Flood y Query Flood*

(Imagen de: htop mostrando el proceso node al 100 % durante HTTP Flood y múltiples procesos worker de postgres consumiendo CPU durante Query Flood, junto al dashboard en http://localhost:3000)

## 3.2 Insert Flood y Lock Contention

Durante Insert Flood (8 trabajadores con lotes de 500 filas), se insertaron 3.984 lotes en 16 segundos (1.992.000 filas). La escritura al WAL elevó la columna bo de vmstat a 50.676 bloques/s, el parámetro %iowait en iostat subió a 4,74 % y el Block I/O de escritura en mp_postgres pasó de 213 MB a 1,41 GB. En Lock Contention (10 trabajadores con retención de 1,5 s mediante SELECT FOR UPDATE y pg_sleep), la CPU bajó a 13,8 %, pero la latencia media saltó a 11.510,5 ms (máxima de 15.081,8 ms) al acumularse 9 sesiones en espera de bloqueo y 9 filas con granted = f en pg_locks.

**Figura 4**

*Incremento de escritura en disco en iostat y docker stats durante Insert Flood*

(Imagen de: terminal con iostat -xz 2 mostrando el aumento en %iowait y tasas de escritura wkB/s junto con docker stats mostrando el crecimiento de Block I/O en mp_postgres)

**Figura 5**

*Transacciones bloqueadas en pg_stat_activity y pg_locks durante Lock Contention*

(Imagen de: consulta SQL en pgAdmin o psql ejecutando SELECT pid, relation::regclass, mode, granted FROM pg_locks WHERE NOT granted mostrando las filas con granted = f y el contador de Lock Wait en rojo en el dashboard)

# 4. Escenario 3: Entrenamiento de Modelo IA y Ejecución Simultánea (Actividad 2)

En el entrenamiento aislado de la red convolucional (285.632.650 parámetros, IMG_SIZE = 1500, BATCH_SIZE = 1), el contenedor mp_jupyter registró 847,28 % de CPU y 6,28 GiB de RAM (4,94 GiB RSS en el proceso python3), empujando la RAM global hasta 85,8 % y activando swap en vmstat (so = 16.166 KB/s). Se completaron 13 batches con un promedio de 2,88 s por batch.

Al ejecutar en paralelo HTTP Flood (10 trabajadores), Query Flood (10 trabajadores) y el entrenamiento neuronal, la CPU del sistema alcanzó un pico de 93,4 % (promedio 87,3 %), el Load Average subió a 12,50 y la cola de ejecución en vmstat llegó a 16 procesos (r = 16), dejando solo 7 % de CPU ociosa. El contenedor mp_jupyter consumió 736,60 % de CPU y 7,62 GiB de RAM, mp_nextjs 91,34 % y mp_postgres 42,81 %. La latencia media de HTTP Flood subió de 160,5 ms a 401,2 ms (+150 %) y la de Query Flood pasó de 26,4 ms a 443,0 ms (+1.578 %).

**Figura 6**

*Entrenamiento de PyTorch en JupyterLab y consumo de python3 en htop*

(Imagen de: JupyterLab en http://localhost:8888 ejecutando la celda 4 de training_ai_model.ipynb junto con htop mostrando el proceso python3 consumiendo múltiples núcleos y memoria RAM)

**Figura 7**

*Saturación global durante la ejecución simultánea (htop, docker stats, vmstat y pg_stat_activity)*

(Imagen de: las cuatro terminales organizadas en pantalla mostrando htop con load average superior a 12, docker stats con mp_jupyter, mp_nextjs y mp_postgres activos, vmstat registrando r = 16 y actividad de swap, y pg_stat_activity)

# 5. Escenario 4: Optimización Aplicada y Recuperación del Sistema

Manteniendo la misma carga simultánea, se aplicó la limitación de recursos mediante docker update --cpus 1.0 mp_jupyter. De inmediato, el consumo de mp_jupyter quedó acotado a 101,73 % de CPU, la CPU promedio del sistema cayó de 87,3 % a 40,7 % y la cola de ejecución en vmstat descendió de 16 a 2 procesos. Las latencias web se redujeron más de un 55 %: HTTP Flood bajó de 401,2 ms a 180,3 ms y Query Flood de 443,0 ms a 198,5 ms, casi duplicando las peticiones completadas sin errores. Al detener el dashboard e interrumpir el kernel de JupyterLab, los contenedores volvieron a 0,00 % de CPU, la RAM bajó a 42,4 % y el tiempo ocioso en vmstat retornó al 91 %.

**Figura 8**

*Aplicación de docker update --cpus 1.0 mp_jupyter y mejora en latencia web*

(Imagen de: terminal ejecutando docker update --cpus 1.0 mp_jupyter y docker stats mostrando mp_jupyter limitado a ~100 % CPU junto con la caída de latencia en el dashboard web)

**Figura 9**

*Estado de recuperación del sistema dos minutos después de detener ambas cargas*

(Imagen de: htop, docker stats y vmstat después de detener el dashboard e interrumpir el kernel del notebook, mostrando CPU en reposo y liberación de memoria RAM)

# 6. Referencias

Docker Inc. (2024). *Runtime options with Memory, CPUs, and GPUs — Docker Docs*. https://docs.docker.com/engine/containers/resource_constraints/

Godard, S. (2024). *iostat(1) — Linux manual page (sysstat)*. https://man7.org/linux/man-pages/man1/iostat.1.html

Kerrisk, M. (2024). *vmstat(8) — Linux manual page (procps-ng)*. https://man7.org/linux/man-pages/man8/vmstat.8.html

Muhammad, H. (2024). *htop(1) — Interactive process viewer manual*. https://htop.dev/

PostgreSQL Global Development Group. (2024). *PostgreSQL 16 Documentation: Monitoring Database Activity*. https://www.postgresql.org/docs/16/monitoring-stats.html
