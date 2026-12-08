# Turtle-Watch Studio — Python ML Inference Service

FastAPI microservice serving the eight fitted BALLADEER ADHD attention-screening pipelines (`rf_combined`, `xgb_behaviour`, `svm_gaze`, `lr_gaze`, `rf_gaze`, `xgb_gaze`, `rf_gaze_int`, `xgb_gaze_int`) with exact preprocessing parity and genuine `shap.TreeExplainer` explanations.

## Required Private Artifacts (`ml-service/artifacts/`)

Place the exported Colab deployment artifacts into `ml-service/artifacts/` (or point `ML_ARTIFACTS_DIR` to a private disk/volume). These files are excluded from Git via `.gitignore`:

- `model_metadata.json`
- `feature_schema.json`
- `rf_combined.joblib`
- `xgb_behaviour.joblib`
- `svm_gaze.joblib`
- `lr_gaze.joblib`
- `rf_gaze.joblib`
- `xgb_gaze.joblib`
- `rf_gaze_int.joblib`
- `xgb_gaze_int.joblib`
- `xgb_behaviour.json`, `xgb_gaze.json`, `xgb_gaze_int.json`

## Local Verification (Stage 2 Parity Tests)

```bash
cd ml-service
.venv/bin/pytest -v tests/test_parity.py
```

## Running Locally

```bash
cd ml-service
ML_SERVICE_API_KEY=your-dev-secret .venv/bin/uvicorn app:app --host 0.0.0.0 --port 8000
```

## Endpoints

- `GET /health` — Service readiness, loaded/missing artifact report, dependency versions
- `GET /models` — Metadata and load status for all 8 models
- `GET /models/{model_name}` — Full feature order, thresholds, score type, and parameters
- `POST /predict` — Preprocessing + `predict_proba` (RF/XGB/LR) or `decision_function` (SVM)
- `POST /explain` — Genuine `shap.TreeExplainer` (RF probability scale, XGB log-odds scale) or exact linear log-odds attribution (LR)
- `POST /predict-and-explain` — Combined prediction and explanation response
