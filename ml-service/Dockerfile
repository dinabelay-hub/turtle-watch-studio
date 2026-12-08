FROM python:3.13.18-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    OPENBLAS_NUM_THREADS=1 \
    OMP_NUM_THREADS=1
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py service.py stage4_pipeline.py feature_extraction.py model_components.py ./
COPY start.sh fetch_artifacts.py verify_artifacts.py model_checksums.json deployment_artifact_checksums.json ./
EXPOSE 8001
CMD ["bash", "/app/start.sh"]
