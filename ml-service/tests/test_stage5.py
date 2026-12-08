"""Stage 5 verification test suite:
- Hardened live webcam (15-30 Hz) compatibility gate blocking unsupported 60 Hz screening predictions
- SHA-256 checksum & byte-size verification for all 8 private fitted Colab .joblib artifacts
- Tampered artifact rejection before unpickling
- Production ML_SERVICE_API_KEY fail-fast and 401 unauthorized enforcement
- Artifact reload & availability parity across service restarts
"""

from __future__ import annotations

import shutil
import sys
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

ML_SERVICE_DIR = Path(__file__).resolve().parents[1]
if str(ML_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_SERVICE_DIR))

from app import create_app
from service import ModelRegistry
import stage4_pipeline as s4
from verify_artifacts import verify_artifacts_manifest


@pytest.fixture(scope="module")
def registry() -> ModelRegistry:
    return ModelRegistry(artifacts_dir=ML_SERVICE_DIR / "artifacts")


def test_live_webcam_20hz_blocked_from_unsupported_60hz_screening_predictions(
    registry: ModelRegistry,
):
    """Unvalidated 20 Hz browser webcam recordings MUST be blocked from producing screening
    predictions on 60 Hz BALLADEER gaze models, while preserving SQI reporting & feature inspection.
    """
    client = TestClient(create_app(registry=registry))

    # Build a full-duration 279 s recording at 20 Hz (5580 valid samples) + full 4 Robots blocks + 3 Slackline levels
    t_vals = np.arange(0.0, 279.0, 0.05)  # 20 Hz
    gaze_samples = [
        {"t": float(t), "col": int((i // 8) % 47), "row": int((i // 376) % 14), "valid": True}
        for i, t in enumerate(t_vals)
    ]
    robots_blocks = [
        {"block": 1, "speed": 18.5, "omissions": 1, "commissions": 0},
        {"block": 2, "speed": 20.0, "omissions": 2, "commissions": 1},
        {"block": 3, "speed": 19.2, "omissions": 1, "commissions": 1},
        {"block": 4, "speed": 21.1, "omissions": 0, "commissions": 2},
    ]
    slackline_events = [
        {
            "level": lvl,
            "reacted": True,
            "correct": True,
            "duplicated": False,
            "rt": 0.85,
            "flags": [1],
            "focus": True,
            "time": float(lvl + idx),
        }
        for lvl in (1, 6, 11)
        for idx in range(10)
    ]

    for model_key in ("rf_combined", "rf_gaze"):
        resp = client.post(
            "/extract-features",
            json={
                "age": 12,
                "gaze_samples": gaze_samples,
                "robots_blocks": robots_blocks,
                "robots_max_bots": [18, 20, 21, 19, 22, 24, 20, 19, 23, 21, 20, 22, 25, 21],
                "slackline_events": slackline_events,
                "timestamp_unit": "seconds",
                "sampling_hz": 20.0,
                "acquisition_source": "live_webcam",
                "task_protocol": "balladeer-battery",
                "abbreviated_demo": False,
                "target_model": model_key,
                "companion_model": "xgb_behaviour",
                "run_inference": True,
            },
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        # Screening prediction MUST be strictly blocked
        assert body["compatibility"]["compatible"] is False
        assert body["compatibility"]["compatibility_tier"] == "live_webcam_unvalidated"
        assert body["compatibility"]["evidence_category"] == "unvalidated_live_webcam"
        assert body["inference"] is None
        assert any("60 Hz" in reason for reason in body["compatibility"]["blocking_reasons"])
        # Experimental SQI visualization and extracted features remain preserved
        assert body["quality"]["mode"] == "live_webcam_unvalidated"
        assert body["quality"]["original_research_sqi"]["q_SQI"] >= 0.0
        assert body["quality"]["webcam_adapted_sqi"] is not None
        assert len(body["extracted_features"]) > 10


def test_mismatched_low_hz_declared_as_balladeer_is_blocked(registry: ModelRegistry):
    """Even if acquisition_source claims balladeer_60hz, measured sampling < 45 Hz must be blocked."""
    client = TestClient(create_app(registry=registry))
    t_vals = np.arange(0.0, 279.0, 0.05)  # 20 Hz actual
    gaze_samples = [
        {"t": float(t), "col": int((i // 8) % 47), "row": int((i // 376) % 14), "valid": True}
        for i, t in enumerate(t_vals)
    ]
    resp = client.post(
        "/extract-features",
        json={
            "age": 12,
            "gaze_samples": gaze_samples,
            "timestamp_unit": "seconds",
            "sampling_hz": 60.0,
            "acquisition_source": "balladeer_60hz",
            "task_protocol": "attention-robots",
            "target_model": "rf_gaze",
            "companion_model": None,
            "run_inference": True,
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["compatibility"]["compatible"] is False
    assert body["inference"] is None
    assert any("45 Hz" in r or "60 Hz" in r for r in body["compatibility"]["blocking_reasons"])


def test_all_eight_artifacts_pass_sha256_manifest_and_reload_cleanly():
    manifest_res = verify_artifacts_manifest(ML_SERVICE_DIR / "artifacts")
    assert manifest_res["ok"] is True
    assert manifest_res["verified_count"] == 8
    assert manifest_res["expected_count"] == 8
    assert manifest_res["errors"] == {}

    # Simulate service restart by instantiating a fresh ModelRegistry
    restarted = ModelRegistry(artifacts_dir=ML_SERVICE_DIR / "artifacts")
    health = restarted.health_summary()
    assert health["ready_for_inference"] is True
    assert health["loaded_models_count"] == 8
    assert health["checksums_verified"] is True
    assert health["verified_artifacts_count"] == 8
    assert health["checksum_errors"] == {}


def test_tampered_artifact_rejected_before_unpickling(tmp_path: Path):
    """Modifying even 1 byte of a .joblib file must fail SHA-256 verification and prevent loading."""
    src_dir = ML_SERVICE_DIR / "artifacts"
    for fname in (
        "model_metadata.json",
        "feature_schema.json",
        "model_checksums.json",
        "lr_gaze.joblib",
    ):
        shutil.copy2(src_dir / fname, tmp_path / fname)

    tampered = tmp_path / "lr_gaze.joblib"
    raw = bytearray(tampered.read_bytes())
    raw[-1] ^= 0xFF
    tampered.write_bytes(bytes(raw))

    reg = ModelRegistry(artifacts_dir=tmp_path)
    entry = reg.get_entry("lr_gaze")
    assert entry.status == "checksum_mismatch"
    assert entry.pipeline is None
    assert "lr_gaze.joblib" in reg.checksum_errors
    assert reg.health_summary()["checksums_verified"] is False
    assert reg.health_summary()["ready_for_inference"] is False


def test_ml_service_api_key_enforcement_and_production_fail_fast(
    monkeypatch: pytest.MonkeyPatch, registry: ModelRegistry
):
    # 1. Production mode without ML_SERVICE_API_KEY MUST fail fast
    monkeypatch.setenv("ML_ENV", "production")
    monkeypatch.delenv("ML_SERVICE_API_KEY", raising=False)
    with pytest.raises(RuntimeError, match="ML_SERVICE_API_KEY"):
        create_app(registry=registry)

    # 2. Production mode with valid >=16-char key boots & enforces 401 on missing/wrong key
    secret_key = "stage5-test-ml-api-key-32-chars-ok"
    monkeypatch.setenv("ML_SERVICE_API_KEY", secret_key)
    app = create_app(registry=registry)
    client = TestClient(app)

    # /health stays accessible for Render health check
    r_health = client.get("/health")
    assert r_health.status_code == 200
    assert r_health.json()["checksums_verified"] is True

    # Protected endpoints reject missing or invalid X-API-Key
    assert client.get("/models").status_code == 401
    assert client.get("/models", headers={"X-API-Key": "wrong-key"}).status_code == 401
    assert client.get("/demo-recordings").status_code == 401
    assert client.post("/predict", json={"model_name": "rf_combined", "records": [{"age": 12}]}).status_code == 401

    # Valid X-API-Key succeeds
    r_ok = client.get("/models", headers={"X-API-Key": secret_key})
    assert r_ok.status_code == 200
    assert r_ok.json()["count"] == 8


def test_public_ml_service_exposes_only_minimal_readiness(monkeypatch, registry):
    monkeypatch.setenv("ML_PUBLIC_SERVICE", "true")
    monkeypatch.setenv("ML_SERVICE_API_KEY", "synthetic-public-service-test-key")
    client = TestClient(create_app(registry=registry))
    assert client.get("/ready").json() == {"ready": True}
    for route in ("/health", "/models", "/protocol-spec", "/demo-recordings", "/openapi.json"):
        assert client.get(route).status_code == 401
    for route in ("/predict", "/explain", "/predict-and-explain", "/extract-features", "/degrade-and-evaluate"):
        assert client.post(route, json={}).status_code == 401
    headers = {"X-API-Key": "synthetic-public-service-test-key"}
    assert client.get("/health", headers=headers).json()["loaded_models_count"] == 8
    assert client.get("/openapi.json", headers=headers).status_code == 404
