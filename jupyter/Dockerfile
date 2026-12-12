FROM jupyter/base-notebook:latest

# Fuerza preferencia IPv4 dentro del contenedor de build para evitar cortes IPv6 en Docker NAT
USER root
RUN echo "precedence ::ffff:0:0/96 100" >> /etc/gai.conf
USER ${NB_UID}

# Capa 1: librerías base de análisis y monitoreo (cacheable)
RUN pip install --no-cache-dir --default-timeout=300 --retries 10 \
    numpy matplotlib psutil

# Capa 2: PyTorch CPU-only (sin torchvision para reducir tamaño de descarga)
RUN pip install --no-cache-dir --default-timeout=300 --retries 10 \
    --index-url https://download.pytorch.org/whl/cpu \
    torch
