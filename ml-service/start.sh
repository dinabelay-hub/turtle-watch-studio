#!/usr/bin/env bash
set -euo pipefail

# 1. Verify or fetch private .joblib model artifacts and check all 8 SHA-256 checksums
python /app/fetch_artifacts.py

# 2. Launch one FastAPI worker on the assigned Render port
exec uvicorn app:app \
  --host 0.0.0.0 \
  --port "${PORT:-8001}" \
  --workers 1 \
  --log-level warning
