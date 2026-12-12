# 1. Resumen

Este documento presenta el diseño, ejecución y análisis experimental de un entorno de servidor multicapa sometido a condiciones controladas de sobrecarga sobre Linux. La arquitectura se desplegó mediante Docker Compose integrando cuatro servicios que comparten los recursos físicos de un equipo con 12 núcleos lógicos y 15 GiB de memoria RAM: una aplicación web desarrollada en Next.js 14 con TypeScript, un motor PostgreSQL 16, pgAdmin 4 y un entorno JupyterLab con PyTorch. Sobre esta base se implementaron cuatro mecanismos de estrés web y de base de datos (HTTP Flood, Query Flood, Insert Flood y Lock Contention) junto con el entrenamiento concurrente de una red neuronal convolucional de 285,6 millones de parámetros. Mediante htop, vmstat, iostat, docker stats, pg_stat_activity y pg_locks se evaluaron seis escenarios: reposo, carga web individual, entrenamiento de inteligencia artificial, ejecución simultánea, optimización por cuota de CPU y recuperación. Durante la concurrencia sin límites, el uso de CPU alcanzó un pico de 93,4 %, el promedio de carga superó los núcleos disponibles (12,50) y las latencias de HTTP Flood y Query Flood aumentaron hasta 401,2 ms y 443,0 ms respectivamente. Al limitar el contenedor de entrenamiento a un núcleo con docker update --cpus 1.0 mp_jupyter, la CPU media descendió a 40,7 % y las latencias web se redujeron más de un 55 %, confirmando que el aislamiento mediante grupos de control protege la disponibilidad de los servicios productivos.

# 2. Introducción

Los servidores modernos suelen alojar múltiples servicios sobre una misma máquina física o virtual mediante contenedores. Aunque esta estrategia simplifica el despliegue y el aislamiento lógico de procesos, todos los contenedores compiten por los mismos núcleos de procesador, memoria principal y ancho de banda de disco del sistema operativo anfitrión. Cuando coinciden cargas transaccionales sensibles a la latencia con procesos analíticos de cómputo intensivo, el rendimiento del servicio principal puede degradarse con rapidez si no existen políticas de control de recursos.

El problema abordado en este proyecto consiste en reproducir esa contención en un entorno controlado, observar sus síntomas a través de herramientas nativas de Linux y establecer una cadena causal verificable entre cada acción ejecutada, el proceso afectado, el recurso saturado, la métrica observable y la decisión de gestión aplicada. Para lograrlo se plantearon cinco objetivos: validar la arquitectura multi-contenedor sobre Linux, construir una aplicación web capaz de generar carga medible sobre HTTP y PostgreSQL, ejecutar de forma simultánea dicha aplicación junto con un entrenamiento neuronal en PyTorch, diagnosticar los cuellos de botella con herramientas de monitoreo del sistema operativo y evaluar cuantitativamente el impacto de las medidas de optimización.

El resto del documento se organiza de la siguiente manera. La sección 3 sintetiza los fundamentos teóricos sobre planificación de procesos, memoria virtual, contenedores y monitoreo en Linux. La sección 4 detalla el hardware de prueba, la arquitectura Docker, los algoritmos de estrés implementados y el protocolo experimental. La sección 5 presenta las tablas comparativas y los hallazgos cuantitativos de los seis escenarios evaluados. La sección 6 responde al análisis causal de cada cuello de botella y justifica las optimizaciones aplicadas. Finalmente, la sección 7 recoge las conclusiones y el trabajo futuro, seguido de las referencias bibliográficas.

# 3. Marco Teórico

Un sistema operativo administra el acceso concurrente de los procesos a la CPU, la memoria y los dispositivos de entrada y salida (Silberschatz et al., 2018). En Linux, el planificador reparte el tiempo de procesador entre los hilos listos para ejecutarse teniendo en cuenta su prioridad estática y el valor nice, que va de -20 (mayor prioridad) a 19 (menor prioridad). Cuando el número de procesos ejecutables supera de forma sostenida la cantidad de núcleos lógicos disponibles, crece la cola de ejecución (r en vmstat) y el promedio de carga (load average), provocando incrementos directos en la latencia de respuesta.

Respecto a la memoria principal, Linux emplea paginación bajo demanda y caché de páginas para acelerar el acceso a disco (Tanenbaum & Bos, 2015). Si los procesos demandan más memoria física que la disponible, el núcleo comienza a transferir páginas hacia el área de intercambio (swap), fenómeno visible en las columnas si (swap in) y so (swap out) de vmstat. Un intercambio intensivo degrada drásticamente el desempeño porque el acceso a almacenamiento secundario es órdenes de magnitud más lento que la RAM. Si la memoria y el swap se agotan por completo, el kernel invoca al Out Of Memory Killer (OOM Killer) para terminar procesos y preservar la estabilidad del sistema.

La contenedorización con Docker implementa virtualización ligera a nivel de sistema operativo sin necesidad de un hipervisor completo (Docker Inc., 2024). Cada contenedor se aísla mediante espacios de nombres (namespaces) para procesos, red y sistema de archivos, mientras que los grupos de control (cgroups) permiten restringir en caliente cuánta CPU o memoria puede consumir un servicio específico mediante comandos como docker update. Adicionalmente, Docker monta por defecto un volumen de memoria compartida /dev/shm de 64 MiB por contenedor, aspecto relevante para bibliotecas de multiprocesamiento como DataLoader de PyTorch (Paszke et al., 2019).

Para observar el comportamiento interno de estos recursos, el administrador cuenta con herramientas especializadas. htop ofrece una vista interactiva del árbol de procesos y el consumo por núcleo (Muhammad, 2024). vmstat reporta estadísticas periódicas de procesos en cola, memoria virtual, swap, bloques de disco e interrupciones, mientras iostat mide el porcentaje de espera por entrada y salida (%iowait) y las tasas de lectura y escritura por dispositivo (Kerrisk, 2024; Godard, 2024). En el plano de datos, PostgreSQL expone las vistas del catálogo pg_stat_activity y pg_locks, que permiten identificar consultas activas, sesiones retenidas en espera de bloqueo y candados no concedidos (PostgreSQL Global Development Group, 2024).

# 4. Metodología

## 4.1 Entorno de Hardware y Arquitectura de Contenedores

Las pruebas se ejecutaron sobre un sistema anfitrión Arch Linux con 12 núcleos lógicos de CPU, 15 GiB de memoria RAM física (7,5 GiB disponibles al inicio de la sesión), 23 GiB de espacio de intercambio y 373 GiB libres en el sistema de archivos raíz. El entorno de laboratorio se orquestó mediante Docker Compose sobre una red interna de tipo bridge denominada mp_network y un volumen persistente mp_pgdata para los datos de PostgreSQL. Para no interferir con servicios locales previamente instalados en el equipo, los puertos externos de PostgreSQL y pgAdmin se mapearon en 5433 y 5051, manteniendo intacta la comunicación interna por el puerto 5432.

**Tabla 1**

*Servicios desplegados en la arquitectura multi-contenedor del laboratorio*

| Servicio | Contenedor | Imagen o construcción | Puerto host | Función principal |
| :--- | :--- | :--- | :---: | :--- |
| Servidor web | mp_nextjs | Next.js 14 y TypeScript (./stress-app) | 3000 | Panel de control y generación de cargas HTTP y SQL |
| Base de datos | mp_postgres | postgres:16 | 5433 | Motor relacional con volumen persistente mp_pgdata |
| Administración BD | mp_pgadmin | dpage/pgadmin4 | 5051 | Panel web de inspección y diagnóstico SQL |
| Entorno IA | mp_jupyter | jupyter/base-notebook + PyTorch CPU (./jupyter) | 8888 | Ejecución de training_ai_model.ipynb con shm_size de 1 GiB |

Nota. El contenedor mp_jupyter se construyó sobre jupyter/base-notebook con PyTorch 2.15.0 CPU, numpy 2.4.6, matplotlib y psutil 5.9.5.

**Figura 1**

*Verificación del entorno inicial con docker ps, docker stats y htop en reposo*

(Imagen de: terminales mostrando la salida de docker ps, htop en vista árbol con F5 filtrado por docker, y docker stats --no-stream en estado baseline antes de iniciar las cargas)

## 4.2 Diseño de la Aplicación Web de Estrés

La aplicación stress-app se implementó en Next.js 14 con App Router y TypeScript, conectándose a mp_postgres mediante el controlador nativo pg con un pool de hasta 60 conexiones simultáneas. Al recibir las primeras solicitudes, la función ensureSchema() crea de forma segura ante concurrencia (mediante una promesa singleton) las tablas stress_items, stress_logs y stress_locks, sembrando 3.000 registros iniciales en las dos primeras y cinco filas objetivo en la tercera.

El mecanismo HTTP Flood (POST /api/stress/http-flood) ejecuta rondas síncronas de derivación criptográfica crypto.pbkdf2Sync con SHA-512 en el hilo principal de Node.js, saturando el event loop y elevando el porcentaje de CPU del proceso node. El mecanismo Query Flood (POST /api/stress/query-flood) ejecuta consultas analíticas SELECT con JOIN entre stress_items y stress_logs, agrupamiento por categoría, cálculo de md5() por registro y ordenamiento descendente, exigiendo los procesos worker de postgres.

Por su parte, Insert Flood (POST /api/stress/insert-flood) inserta lotes configurables mediante generate_series con cadenas aleatorias superiores a 512 bytes, lo que intensifica la escritura hacia el Write-Ahead Log (WAL) y el vaciado de páginas hacia disco. Finalmente, Lock Contention (POST /api/stress/lock-contention) abre transacciones explícitas (BEGIN), adquiere un bloqueo exclusivo de fila sobre stress_locks (id = 1) mediante SELECT ... FOR UPDATE, retiene el candado con pg_sleep() y actualiza el contador antes de confirmar (COMMIT), forzando a las transacciones competidoras a esperar en estado de bloqueo. El endpoint GET /api/metrics reporta cada 1,5 segundos el porcentaje instantáneo de CPU (calculado por deltas de os.cpus()), el load average, la RAM utilizada y los contadores en vivo de pg_stat_activity y pg_locks.

**Figura 2**

*Panel de control web de la aplicación de estrés en funcionamiento*

(Imagen de: navegador web en http://localhost:3000 mostrando el dashboard de Servidor Bajo Estrés con los controles deslizantes, tarjetas de métricas en vivo y botones de los cuatro mecanismos)

## 4.3 Modelo de Entrenamiento de Inteligencia Artificial y Protocolo de Pruebas

Para la segunda fuente de carga se utilizó el cuaderno training_ai_model.ipynb dentro de mp_jupyter. Considerando los 7,5 GiB de RAM libre disponibles en el equipo y las recomendaciones de la guía para equipos de 8 GiB, se ajustó IMG_SIZE = 1500 y BATCH_SIZE = 1. La red convolucional profunda empleada en las mediciones cuenta con tres bloques convolucionales, una capa AdaptiveAvgPool2d y capas densas de 4.096 neuronas que totalizan 285.632.650 parámetros (1,14 GiB únicamente en pesos en precisión simple, elevándose a 4,94 GiB de RSS al sumar gradientes y estados del optimizador Adam).

El protocolo experimental evaluó seis escenarios secuenciales: reposo (baseline), activación individual de los cuatro mecanismos web, entrenamiento aislado de la red neuronal (estres_ia), ejecución simultánea de HTTP Flood más Query Flood junto con el entrenamiento (estres_simultaneo), aplicación de la cuota docker update --cpus 1.0 mp_jupyter manteniendo la carga simultánea (optimizacion) y retorno al reposo (recuperacion). En cada escenario se registraron de forma automatizada archivos .txt de vmstat -t 2, iostat -xz 2, docker stats --no-stream, pg_stat_activity y pg_locks, junto con las latencias medidas por el generador de carga.

# 5. Resultados

## 5.1 Comparativa Global de Recursos del Sistema Operativo

Los registros recolectados muestran diferencias claras entre el estado de reposo, cada tipo de carga aislada, la contención simultánea y el efecto de la optimización. La Tabla 2 resume las métricas del sistema anfitrión y del motor de base de datos obtenidas en cada escenario.

**Tabla 2**

*Resumen cuantitativo de recursos del sistema operativo y PostgreSQL por escenario*

| Escenario | CPU prom. (%) | CPU máx. (%) | RAM máx. (%) | Load Avg máx. | PG activas máx. | Lock Wait / pg_locks |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Reposo (baseline) | 5,6 | 7,4 | 51,3 | 2,64 | 1 | 0 / 0 |
| HTTP Flood (12 workers) | 17,2 | 20,9 | 51,3 | 2,41 | 1 | 0 / 0 |
| Query Flood (12 workers) | 69,6 | 81,0 | 51,8 | 4,12 | 7 | 0 / 0 |
| Insert Flood (8 workers, lote 500) | 61,4 | 66,7 | 51,6 | 5,95 | 7 | 0 / 0 |
| Lock Contention (10 workers, 1,5 s) | 13,8 | 27,8 | 52,1 | 5,95 | 11 | 9 / 9 |
| Entrenamiento IA aislado | 74,7 | 90,7 | 85,8 | 7,69 | 1 | 0 / 0 |
| Estrés simultáneo (Web + IA) | 87,3 | 93,4 | 82,5 | 12,50 | 2 | 0 / 0 |
| Optimización (--cpus 1.0) | 40,7 | 72,7 | 80,3 | 12,14 | 3 | 0 / 0 |
| Recuperación post-estrés | 10,4 | 15,8 | 42,4 | 6,15 | 1 | 0 / 0 |

Nota. El equipo dispone de 12 núcleos lógicos; un Load Average superior a 12,0 indica saturación plena de la cola de CPU.

## 5.2 Consumo por Contenedor y Actividad de I/O y Swap

El desglose mediante docker stats, vmstat e iostat permitió atribuir con precisión qué contenedor generó cada pico de consumo. La Tabla 3 compara los valores representativos de cada contenedor y del subsistema de memoria y disco en los momentos críticos de la práctica.

**Tabla 3**

*Consumo por contenedor en docker stats y métricas de vmstat e iostat por escenario*

| Escenario | mp_nextjs CPU% | mp_postgres CPU% | mp_jupyter CPU% / RAM | vmstat (r / so / bo) | iostat %iowait |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Reposo (baseline) | 0,00 | 0,00 | 0,00 / 78,4 MiB | 0 / 0 / 0 | 1,68 |
| HTTP Flood | 115,20 | 0,00 | 0,00 / 78,4 MiB | 5 / 0 / 6 | 1,70 |
| Query Flood | 102,75 | 600,31 | 0,00 / 78,4 MiB | 9 / 0 / 4 | 0,67 |
| Insert Flood | 93,62 | 227,19 | 0,00 / 78,4 MiB | 5 / 0 / 50.676 | 4,74 |
| Lock Contention | 0,30 | 0,16 | 0,09 / 79,4 MiB | 2 / 0 / 8.820 | 2,02 |
| Entrenamiento IA aislado | 0,00 | 0,05 | 847,28 / 6,28 GiB | 11 / 16.166 / 20.876 | 0,34 |
| Estrés simultáneo | 91,34 | 42,81 | 736,60 / 7,62 GiB | 16 / 76 / 564 | 0,21 |
| Optimización (--cpus 1.0) | 102,38 | 50,66 | 101,73 / 4,68 GiB | 2 / 0 / 468 | 1,66 |
| Recuperación | 0,00 | 0,00 | 0,00 / 72,7 MiB | 2 / 0 / 2 | 1,92 |

Nota. En vmstat, r corresponde a procesos ejecutables en cola, so a kilobytes por segundo enviados a swap y bo a bloques por segundo escritos a disco.

**Figura 3**

*Evidencia en htop y pg_stat_activity durante los mecanismos de la Actividad 1*

(Imagen de: htop mostrando procesos node y postgres durante Query Flood e Insert Flood, junto con la salida de pg_locks mostrando las 9 transacciones bloqueadas en Lock Contention)

**Figura 4**

*Monitoreo simultáneo de htop, docker stats y vmstat durante la ejecución concurrente (Web + IA)*

(Imagen de: pantalla con cuatro terminales en paralelo mostrando htop con python3, node y postgres compitiendo por CPU, docker stats con mp_jupyter >700 %, vmstat con r=16 y el dashboard web con latencia elevada)

## 5.3 Impacto en Latencia Web y Velocidad de Entrenamiento

La degradación experimentada por los usuarios finales y el efecto de la optimización se cuantificaron directamente en las latencias HTTP/SQL y en el tiempo promedio por batch del modelo de PyTorch. Estos resultados se condensan en la Tabla 4.

**Tabla 4**

*Latencia de los endpoints web y tiempo por batch del modelo IA antes y después de optimizar*

| Métrica / Carga evaluada | Peticiones o batches | Errores | Latencia o tiempo prom. | Latencia máx. |
| :--- | :---: | :---: | :---: | :---: |
| HTTP Flood aislado (12 workers) | 1.201 pet. | 0 | 160,5 ms | 213,9 ms |
| Query Flood aislado (12 workers) | 7.266 pet. | 0 | 26,4 ms | 107,9 ms |
| Insert Flood aislado (8 workers) | 3.984 lotes | 0 | 32,1 ms | 103,0 ms |
| Lock Contention aislado (10 workers) | 19 tx. | 0 | 11.510,5 ms | 15.081,8 ms |
| Entrenamiento IA aislado | 13 batches | 0 | 2,88 s/batch | 3,16 s/batch |
| Simultáneo — HTTP Flood (10 workers) | 1.127 pet. | 0 | 401,2 ms | 732,4 ms |
| Simultáneo — Query Flood (10 workers) | 1.024 pet. | 0 | 443,0 ms | 855,4 ms |
| Simultáneo — Entrenamiento IA | 14 batches | 0 | 3,32 s/batch | 3,39 s/batch |
| Optimización — HTTP Flood (10 workers) | 2.113 pet. | 0 | 180,3 ms | 269,7 ms |
| Optimización — Query Flood (10 workers) | 1.919 pet. | 0 | 198,5 ms | 292,1 ms |
| Optimización — Entrenamiento IA | 2 batches | 0 | 22,91 s/batch | 24,13 s/batch |

**Figura 5**

*Efecto de la optimización con docker update y estado de recuperación del sistema*

(Imagen de: terminal ejecutando docker update --cpus 1.0 mp_jupyter junto con docker stats mostrando mp_jupyter acotado a ~100 % CPU, reducción de latencia en el dashboard y retorno final al reposo)

# 6. Análisis

## 6.1 Análisis Causal de los Escenarios de la Aplicación Web

En HTTP Flood, el proceso causante del estrés fue node dentro de mp_nextjs. El recurso cuello de botella fue el hilo único del event loop de Node.js, detectado en docker stats al alcanzar 115,20 % de CPU mientras mp_postgres permanecía en 0,00 %. Debido a que crypto.pbkdf2Sync bloquea el bucle de eventos de manera síncrona, las 12 conexiones concurrentes formaron cola y elevaron la latencia promedio a 160,5 ms sin consumir memoria significativa.

En Query Flood, el cuello de botella se trasladó a los procesos worker de postgres dentro de mp_postgres. Se detectó mediante docker stats (600,31 % de CPU, equivalente a seis núcleos completos), vmstat (67 % de CPU en espacio de usuario y 43.358 cambios de contexto por segundo) y pg_stat_activity con hasta siete consultas activas simultáneas. La agregación con JOIN y cálculo de md5() obligó al motor a realizar recorridos y ordenamientos intensivos en memoria y CPU.

En Insert Flood, la inserción de 3.984 lotes de 500 filas (casi dos millones de registros en 16 segundos) generó una presión directa sobre el subsistema de escritura de PostgreSQL y el disco. El cuello de botella se identificó por el salto de vmstat bo de 0 a 50.676 bloques por segundo, el aumento de %iowait en iostat hasta 4,74 % y el crecimiento de la escritura acumulada en Block I/O de mp_postgres desde 213 MB hasta 1,41 GB.

En Lock Contention ocurrió un fenómeno inverso en términos de CPU: el consumo del procesador cayó a 13,8 % y mp_postgres apenas registró 0,16 % de CPU, pero la latencia promedio se disparó hasta 11.510,5 ms (máximo de 15.081,8 ms). El cuello de botella no fue el hardware físico sino la contención lógica por un recurso exclusivo (la fila id = 1 de stress_locks). Se detectó de forma inequívoca mediante pg_stat_activity (9 sesiones en estado Lock) y pg_locks, que reportó exactamente 9 candados con granted = f (ocho AccessExclusiveLock sobre stress_locks y un ShareLock).

## 6.2 Diagnóstico de Memoria Compartida y Contención Simultánea (Web + IA)

Durante el primer intento de ejecutar el entrenamiento de PyTorch con DataLoader(num_workers=1), el contenedor mp_jupyter interrumpió la ejecución con el error RuntimeError: unable to allocate shared memory(shm): No space left on device (28). El diagnóstico reveló que Docker asigna por defecto únicamente 64 MiB a /dev/shm; al transferir imágenes sintéticas de 1500 por 1500 píxeles en precisión simple (~27 MB por imagen) entre procesos trabajadores, el volumen temporal se agotó de inmediato. La solución aplicada consistió en configurar shm_size: "1gb" en docker-compose.yml, lo cual permitió completar el entrenamiento sin fallos.

Con el entorno corregido, el entrenamiento aislado de la red de 285,6 millones de parámetros llevó al proceso python3 de mp_jupyter a consumir 847,28 % de CPU y 6,28 GiB de RAM (4,94 GiB de RSS en el proceso principal), elevando la memoria global del host hasta 85,8 % y disparando la transferencia de páginas a swap (so = 16.166 KB/s en vmstat, con 3,02 GiB acumulados en swpd).

Al activar simultáneamente HTTP Flood, Query Flood y el entrenamiento neuronal, los procesos python3, node y postgres compitieron por los mismos 12 núcleos lógicos. El sistema alcanzó 93,4 % de CPU máxima, un load average de 12,50 y 16 procesos en cola de ejecución (r = 16), con solo 7 % de CPU ociosa. Como consecuencia directa de esta contención, la latencia promedio de HTTP Flood aumentó un 150 % (de 160,5 ms a 401,2 ms) y la de Query Flood se multiplicó casi por diecisiete (de 26,4 ms a 443,0 ms), mientras que cada batch de entrenamiento pasó de 2,88 s a 3,32 s (+15,3 %).

## 6.3 Justificación y Evaluación de la Decisión de Optimización

Para resolver la degradación del servidor web sin detener el entrenamiento analítico, se aplicó una restricción de cuota de CPU a nivel de cgroups mediante docker update --cpus 1.0 mp_jupyter (complementable a nivel de proceso con renice -n 10 -p PID y la reducción de num_workers a 0 en el DataLoader). La decisión se fundamenta en que los servicios HTTP y SQL tienen requisitos estrictos de tiempo de respuesta, mientras que el entrenamiento por lotes tolera mayor duración total.

El efecto medido fue inmediato: el consumo de mp_jupyter quedó contenido en 101,73 % de CPU (un núcleo), la CPU promedio del host bajó de 87,3 % a 40,7 % y la cola de ejecución en vmstat cayó de 16 a 2 procesos. Gracias a la liberación de núcleos para node y postgres, la latencia promedio de HTTP Flood descendió de 401,2 ms a 180,3 ms (-55,1 %) y la de Query Flood bajó de 443,0 ms a 198,5 ms (-55,2 %), casi duplicando el número de peticiones atendidas con cero errores. Como contrapartida esperada, el tiempo por batch en PyTorch pasó de 3,32 s a 22,91 s. Finalmente, al detener ambas cargas, los contenedores regresaron a 0,00 % de CPU y la memoria del sistema se estabilizó en 42,4 %, verificando la recuperación completa del entorno.

# 7. Conclusiones

La práctica permitió comprobar en un entorno real cómo cargas de distinta naturaleza producen síntomas diferenciados en Linux: el cálculo síncrono en Node.js satura un núcleo de CPU, las agregaciones SQL escalan el consumo multinúcleo en PostgreSQL, las inserciones masivas elevan el tráfico de bloques y %iowait, los bloqueos transaccionales disparan la latencia con CPU casi inactiva y el entrenamiento neuronal presiona simultáneamente CPU, memoria compartida /dev/shm y swap.

La medición cuantitativa demostró que la ejecución concurrente de una carga analítica de PyTorch sin restricciones junto a un servidor web productivo degrada las latencias de respuesta entre un 150 % y un 1.578 % al superar el número de núcleos lógicos disponibles. Aplicar límites de recursos mediante docker update --cpus 1.0 redujo en más de un 55 % las latencias web y eliminó la saturación de la cola de procesos, validando el uso de cgroups como mecanismo operativo eficaz para proteger servicios críticos.

Entre las limitaciones del laboratorio se identificó que las pruebas se ejecutaron únicamente sobre CPU sin aceleración por GPU y durante ventanas acotadas para evitar la intervención abrupta del OOM Killer sobre el escritorio del equipo anfitrión. Como trabajo futuro se propone incorporar métricas persistentes con Prometheus y Grafana, evaluar políticas de calidad de servicio en disco (blkio en cgroups v2) frente a ráfagas de escritura WAL y automatizar alertas ante incrementos sostenidos en pg_locks o vmstat so.

# 8. Referencias

Docker Inc. (2024). *Runtime options with Memory, CPUs, and GPUs — Docker Docs*. https://docs.docker.com/engine/containers/resource_constraints/

Godard, S. (2024). *iostat(1) — Linux manual page (sysstat)*. https://man7.org/linux/man-pages/man1/iostat.1.html

Kerrisk, M. (2024). *vmstat(8) — Linux manual page (procps-ng)*. https://man7.org/linux/man-pages/man8/vmstat.8.html

Muhammad, H. (2024). *htop(1) — Interactive process viewer manual*. https://htop.dev/

Paszke, A., Gross, S., Massa, F., Lerer, A., Bradbury, J., Chanan, G., Killeen, T., Lin, Z., Gimelshein, N., Antiga, L., Desmaison, A., Köpf, A., Yang, E., DeVito, Z., Raison, M., Tejani, A., Chilamkurthy, S., Steiner, B., Fang, L., ... Chintala, S. (2019). PyTorch: An imperative style, high-performance deep learning library. *Advances in Neural Information Processing Systems*, 32, 8024–8035.

PostgreSQL Global Development Group. (2024). *PostgreSQL 16 Documentation: Monitoring Database Activity (pg_stat_activity and pg_locks)*. https://www.postgresql.org/docs/16/monitoring-stats.html

Silberschatz, A., Galvin, P. B., & Gagne, G. (2018). *Operating System Concepts* (10th ed.). Wiley.

Tanenbaum, A. S., & Bos, H. (2015). *Modern Operating Systems* (4th ed.). Pearson.
