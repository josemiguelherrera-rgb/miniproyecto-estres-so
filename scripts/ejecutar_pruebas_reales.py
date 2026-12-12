#!/usr/bin/env python3
"""
Ejecuta la batería real de pruebas de estrés y monitoreo del mini-proyecto:
1. baseline (reposo)
2. estres_web (HTTP Flood, Query Flood, Insert Flood, Lock Contention individuales + HTTP+Query)
3. estres_ia (entrenamiento PyTorch CNN dentro de mp_jupyter)
4. estres_simultaneo (HTTP Flood + Query Flood + entrenamiento PyTorch al mismo tiempo)
5. optimizacion (carga simultánea + docker update --cpus 1.0 mp_jupyter)
6. recuperacion (estado posterior tras detener ambas cargas)

Guarda todos los archivos .txt requeridos por el entregable E5 en evidencias/
y un resumen JSON cuantitativo para el informe técnico.
"""
import concurrent.futures
import json
import os
import subprocess
import threading
import time
import urllib.request
from datetime import datetime
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
EVID_DIR = BASE_DIR / "evidencias"
EVID_DIR.mkdir(parents=True, exist_ok=True)
API_BASE = "http://localhost:3000"

PYTORCH_SCRIPT = r"""
import os, time, psutil, torch
import numpy as np
import torch.nn as nn
import torch.optim as optim
from torch.utils.data import Dataset, DataLoader

print(f"CPU_LOGICOS={psutil.cpu_count(logical=True)} RAM_TOTAL_GB={psutil.virtual_memory().total/1e9:.2f} TORCH_THREADS={torch.get_num_threads()}", flush=True)

class ExtremeStressDataset(Dataset):
    def __init__(self, num_samples=30, img_size=1500):
        self.num_samples = num_samples
        self.img_size = img_size
    def __len__(self):
        return self.num_samples
    def __getitem__(self, idx):
        img = np.random.randn(3, self.img_size, self.img_size).astype(np.float32)
        label = np.random.randint(0, 10)
        return torch.from_numpy(img), torch.tensor(label)

class ResourceIntensiveModel(nn.Module):
    def __init__(self):
        super().__init__()
        self.conv_layers = nn.Sequential(
            nn.Conv2d(3, 64, kernel_size=3, stride=2, padding=1),
            nn.ReLU(),
            nn.Conv2d(64, 128, kernel_size=3, stride=2, padding=1),
            nn.ReLU(),
            nn.Conv2d(128, 256, kernel_size=3, stride=2, padding=1),
            nn.ReLU(),
            nn.AdaptiveAvgPool2d((16, 16))
        )
        self.fc_layers = nn.Sequential(
            nn.Linear(256 * 16 * 16, 4096),
            nn.ReLU(),
            nn.Dropout(0.5),
            nn.Linear(4096, 4096),
            nn.ReLU(),
            nn.Dropout(0.5),
            nn.Linear(4096, 10)
        )
    def forward(self, x):
        x = self.conv_layers(x)
        x = x.view(x.size(0), -1)
        return self.fc_layers(x)

dataset = ExtremeStressDataset(num_samples=40, img_size=1500)
dataloader = DataLoader(dataset, batch_size=1, shuffle=False, num_workers=1)
model = ResourceIntensiveModel()
total_params = sum(p.numel() for p in model.parameters())
print(f"MODEL_PARAMS={total_params} MODEL_MEM_GB={total_params*4/1e9:.2f}", flush=True)

criterion = nn.CrossEntropyLoss()
optimizer = optim.Adam(model.parameters(), lr=0.001)
t_end = time.time() + int(os.environ.get("RUN_SECONDS", "35"))
batch_times = []
batch_idx = 0
while time.time() < t_end:
    for data, target in dataloader:
        if time.time() >= t_end:
            break
        t0 = time.time()
        optimizer.zero_grad()
        out = model(data)
        loss = criterion(out, target)
        loss.backward()
        optimizer.step()
        dt = time.time() - t0
        batch_times.append(dt)
        mem = psutil.Process().memory_info().rss / 1e9
        print(f"BATCH={batch_idx} TIME_S={dt:.2f} LOSS={loss.item():.4f} PROC_RAM_GB={mem:.2f} SYS_RAM_PCT={psutil.virtual_memory().percent} SYS_CPU_PCT={psutil.cpu_percent()}", flush=True)
        batch_idx += 1

avg_bt = sum(batch_times)/len(batch_times) if batch_times else 0
print(f"DONE_IA BATCHES={len(batch_times)} AVG_BATCH_S={avg_bt:.2f}", flush=True)
"""


def sh(cmd: str) -> str:
    res = subprocess.run(cmd, shell=True, capture_output=True, text=True)
    return res.stdout + (res.stderr if res.returncode != 0 else "")


def post_json(path: str, payload: dict, timeout: float = 20.0) -> tuple[bool, float]:
    t0 = time.perf_counter()
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        f"{API_BASE}{path}",
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            resp.read()
            return (200 <= resp.status < 300), (time.perf_counter() - t0) * 1000.0
    except Exception:
        return False, (time.perf_counter() - t0) * 1000.0


def get_metrics() -> dict:
    try:
        with urllib.request.urlopen(f"{API_BASE}/api/metrics", timeout=10) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return {}


def run_web_load(endpoint: str, payload: dict, workers: int, duration: float) -> dict:
    stop_at = time.time() + duration
    latencies = []
    errors = 0
    lock = threading.Lock()

    def worker():
        nonlocal errors
        while time.time() < stop_at:
            ok, lat = post_json(endpoint, payload)
            with lock:
                if ok:
                    latencies.append(lat)
                else:
                    errors += 1

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ex:
        futs = [ex.submit(worker) for _ in range(workers)]
        for f in futs:
            f.result()

    return {
        "endpoint": endpoint,
        "workers": workers,
        "sent": len(latencies) + errors,
        "ok": len(latencies),
        "errors": errors,
        "avg_latency_ms": round(sum(latencies) / len(latencies), 1) if latencies else 0,
        "max_latency_ms": round(max(latencies), 1) if latencies else 0,
    }


def capture_monitors(name: str, samples: int, interval: int = 2) -> dict:
    out_dir = EVID_DIR / name
    out_dir.mkdir(parents=True, exist_ok=True)
    ts_start = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    vm_file = out_dir / f"vmstat_{name}.txt"
    io_file = out_dir / f"iostat_{name}.txt"
    ds_file = out_dir / f"docker_stats_{name}.txt"
    pg_file = out_dir / f"pg_stat_activity_{name}.txt"
    lk_file = out_dir / f"pg_locks_{name}.txt"

    p_vm = subprocess.Popen(["vmstat", "-t", str(interval), str(samples)], stdout=open(vm_file, "w"))
    p_io = subprocess.Popen(["iostat", "-xz", str(interval), str(samples)], stdout=open(io_file, "w"))

    docker_samples = []
    metrics_samples = []
    total_sec = samples * interval
    t_end = time.time() + total_sec

    with open(ds_file, "w") as fds:
        idx = 1
        while time.time() < t_end:
            now = datetime.now().strftime("%H:%M:%S")
            ds_out = sh("docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}\t{{.BlockIO}}\t{{.NetIO}}'")
            fds.write(f"--- Muestra {idx} ({now}) ---\n{ds_out}\n")
            docker_samples.append(ds_out)
            m = get_metrics()
            if m:
                metrics_samples.append(m)
            if idx == max(1, total_sec // 10):
                pg_out = sh('docker exec mp_postgres psql -U admin -d estres_db -c "SELECT state, count(*) FROM pg_stat_activity GROUP BY state;" -c "SELECT pid, now() - query_start AS duration, state, wait_event_type, left(query, 70) FROM pg_stat_activity WHERE state != \'idle\' ORDER BY duration DESC LIMIT 15;"')
                pg_file.write_text(pg_out, encoding="utf-8")
                lk_out = sh('docker exec mp_postgres psql -U admin -d estres_db -c "SELECT pid, relation::regclass, mode, granted FROM pg_locks WHERE NOT granted;"')
                lk_file.write_text(lk_out, encoding="utf-8")
            idx += 1
            time.sleep(min(4, max(0.5, t_end - time.time())))

    p_vm.wait()
    p_io.wait()

    ts_end = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    (out_dir / "timestamps.txt").write_text(f"Inicio: {ts_start}\nFin: {ts_end}\n", encoding="utf-8")

    # Resúmenes numéricos de /api/metrics y vmstat
    cpus = [m.get("cpuPercent", 0) for m in metrics_samples]
    rams = [m.get("ramPercent", 0) for m in metrics_samples]
    loads = [m.get("loadAvg", 0) for m in metrics_samples]
    actives = [m.get("pgStats", {}).get("active", 0) for m in metrics_samples]
    waitings = [m.get("pgStats", {}).get("waiting", 0) for m in metrics_samples]
    plocks = [m.get("pgStats", {}).get("pendingLocks", 0) for m in metrics_samples]

    return {
        "escenario": name,
        "inicio": ts_start,
        "fin": ts_end,
        "cpu_avg_pct": round(sum(cpus) / len(cpus), 1) if cpus else 0,
        "cpu_max_pct": round(max(cpus), 1) if cpus else 0,
        "ram_avg_pct": round(sum(rams) / len(rams), 1) if rams else 0,
        "ram_max_pct": round(max(rams), 1) if rams else 0,
        "load_avg_max": round(max(loads), 2) if loads else 0,
        "pg_active_max": max(actives) if actives else 0,
        "pg_lock_wait_max": max(waitings) if waitings else 0,
        "pg_locks_ungranted_max": max(plocks) if plocks else 0,
    }


def main():
    results = {
        "host": {
            "fecha": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "cpu_cores": int(sh("nproc").strip()),
            "free_h": sh("free -h").strip(),
            "docker_ps": sh("docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'").strip(),
        },
        "escenarios": {},
        "web_detalles": {},
        "ia_logs": {},
    }

    # 1. BASELINE
    print(">>> [1/6] Escenario: baseline", flush=True)
    results["escenarios"]["baseline"] = capture_monitors("baseline", samples=6, interval=2)

    # 2. ACTIVIDAD 1 (mecanismos individuales breves + evidencias)
    print(">>> [2/6] Escenario: estres_web (4 mecanismos)", flush=True)
    for name, ep, payload, workers, dur in [
        ("http_flood", "/api/stress/http-flood", {"intensity": 35}, 12, 16),
        ("query_flood", "/api/stress/query-flood", {}, 12, 16),
        ("insert_flood", "/api/stress/insert-flood", {"batchSize": 500}, 8, 16),
        ("lock_contention", "/api/stress/lock-contention", {"holdSeconds": 1.5}, 10, 14),
    ]:
        print(f"    -> Probando {name}...", flush=True)
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as ex:
            f_load = ex.submit(run_web_load, ep, payload, workers, dur)
            f_mon = ex.submit(capture_monitors, name, max(5, dur // 2), 2)
            results["web_detalles"][name] = f_load.result()
            results["escenarios"][name] = f_mon.result()

    # 3. ACTIVIDAD 2 (solo IA)
    print(">>> [3/6] Escenario: estres_ia (PyTorch CNN)", flush=True)
    ia_log_path = EVID_DIR / "estres_ia" / "pytorch_ia.txt"
    ia_log_path.parent.mkdir(parents=True, exist_ok=True)
    p_ia = subprocess.Popen(
        ["docker", "exec", "-e", "RUN_SECONDS=28", "mp_jupyter", "python3", "-c", PYTORCH_SCRIPT],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True
    )
    mon_ia = capture_monitors("estres_ia", samples=14, interval=2)
    ia_out, _ = p_ia.communicate(timeout=120)
    ia_log_path.write_text(ia_out, encoding="utf-8")
    results["escenarios"]["estres_ia"] = mon_ia
    results["ia_logs"]["estres_ia"] = ia_out.strip().splitlines()[-8:]

    # 4. EJECUCIÓN SIMULTÁNEA (HTTP + Query + IA)
    print(">>> [4/6] Escenario: estres_simultaneo (Web HTTP+Query + IA)", flush=True)
    sim_ia_log = EVID_DIR / "estres_simultaneo" / "pytorch_simultaneo.txt"
    sim_ia_log.parent.mkdir(parents=True, exist_ok=True)
    p_ia2 = subprocess.Popen(
        ["docker", "exec", "-e", "RUN_SECONDS=40", "mp_jupyter", "python3", "-c", PYTORCH_SCRIPT],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True
    )
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
        f_http = ex.submit(run_web_load, "/api/stress/http-flood", {"intensity": 35}, 10, 40)
        f_query = ex.submit(run_web_load, "/api/stress/query-flood", {}, 10, 40)
        f_mon = ex.submit(capture_monitors, "estres_simultaneo", 20, 2)
        results["web_detalles"]["simultaneo_http"] = f_http.result()
        results["web_detalles"]["simultaneo_query"] = f_query.result()
        results["escenarios"]["estres_simultaneo"] = f_mon.result()
    ia_out2, _ = p_ia2.communicate(timeout=120)
    sim_ia_log.write_text(ia_out2, encoding="utf-8")
    results["ia_logs"]["estres_simultaneo"] = ia_out2.strip().splitlines()[-8:]

    # Copia principal vmstat_estres.txt en la raíz del proyecto como menciona el PDF
    src_vm = EVID_DIR / "estres_simultaneo" / "vmstat_estres_simultaneo.txt"
    if src_vm.exists():
        (BASE_DIR / "vmstat_estres.txt").write_text(src_vm.read_text(encoding="utf-8"), encoding="utf-8")

    # 5. OPTIMIZACIÓN (docker update --cpus 1.0 mp_jupyter bajo carga simultánea)
    print(">>> [5/6] Escenario: optimizacion (docker update --cpus 1.0 mp_jupyter)", flush=True)
    sh("docker update --cpus 1.0 mp_jupyter")
    opt_ia_log = EVID_DIR / "optimizacion" / "pytorch_optimizacion.txt"
    opt_ia_log.parent.mkdir(parents=True, exist_ok=True)
    p_ia3 = subprocess.Popen(
        ["docker", "exec", "-e", "RUN_SECONDS=32", "mp_jupyter", "python3", "-c", PYTORCH_SCRIPT],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True
    )
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
        f_http = ex.submit(run_web_load, "/api/stress/http-flood", {"intensity": 35}, 10, 32)
        f_query = ex.submit(run_web_load, "/api/stress/query-flood", {}, 10, 32)
        f_mon = ex.submit(capture_monitors, "optimizacion", 16, 2)
        results["web_detalles"]["optimizacion_http"] = f_http.result()
        results["web_detalles"]["optimizacion_query"] = f_query.result()
        results["escenarios"]["optimizacion"] = f_mon.result()
    ia_out3, _ = p_ia3.communicate(timeout=120)
    opt_ia_log.write_text(ia_out3, encoding="utf-8")
    results["ia_logs"]["optimizacion"] = ia_out3.strip().splitlines()[-8:]

    # Restaurar límite de CPUs en mp_jupyter
    sh("docker update --cpus 0 mp_jupyter")

    # 6. RECUPERACIÓN
    print(">>> [6/6] Escenario: recuperacion (esperando estabilización)", flush=True)
    time.sleep(10)
    results["escenarios"]["recuperacion"] = capture_monitors("recuperacion", samples=8, interval=2)

    out_json = EVID_DIR / "resumen_cuantitativo.json"
    out_json.write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f">>> PRUEBAS COMPLETADAS. Resumen en: {out_json}", flush=True)


if __name__ == "__main__":
    main()
