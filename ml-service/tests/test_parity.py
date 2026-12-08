"""Stage 2 Verification Suite for Turtle-Watch Studio ML Service.

Verifies:
1. Metadata & feature schema contracts for all 8 models.
2. Prediction parity and SHAP TreeExplainer additivity for the 3 native XGBoost JSON models.
3. Fitted .joblib pipeline loading, preprocessing parity (vs *_reference_transformed.csv),
   prediction parity (vs *_reference_predictions.csv), age2 auto-computation, and SHAP
   TreeExplainer additivity for all 8 models.
4. FastAPI HTTP endpoints, input validation, API-key enforcement, and strict 503 failure
   (no fabricated predictions) when artifacts are unavailable.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

SERVICE_DIR = Path(__file__).resolve().parents[1]
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))

from app import create_app  # noqa: E402
from service import (  # noqa: E402
    ALL_EXPECTED_MODELS,
    PRIMARY_MODELS,
    ModelRegistry,
    verify_native_xgb_json_booster,
)

ARTIFACTS_DIR = SERVICE_DIR / "artifacts"
REFERENCE_DIR = SERVICE_DIR / "reference_data"

TREE_MODELS = (
    "rf_combined",
    "xgb_behaviour",
    "rf_gaze",
    "xgb_gaze",
    "rf_gaze_int",
    "xgb_gaze_int",
)
NATIVE_XGB_MODELS = ("xgb_behaviour", "xgb_gaze", "xgb_gaze_int")

EXPECTED_FEATURE_COUNTS = {
    "rf_combined": 70,
    "xgb_behaviour": 33,
    "svm_gaze": 37,
    "lr_gaze": 37,
    "rf_gaze": 37,
    "xgb_gaze": 37,
    "rf_gaze_int": 49,
    "xgb_gaze_int": 49,
}


@pytest.fixture(scope="module")
def registry() -> ModelRegistry:
    return ModelRegistry(artifacts_dir=ARTIFACTS_DIR)


@pytest.fixture(scope="module")
def client(registry: ModelRegistry) -> TestClient:
    return TestClient(create_app(registry=registry))


# ---------------------------------------------------------------------------
# 1. Metadata, feature schema, and age2 input-builder contracts
# ---------------------------------------------------------------------------


def test_metadata_contains_all_eight_models(registry: ModelRegistry) -> None:
    assert set(registry.metadata.keys()) == set(ALL_EXPECTED_MODELS)
    for model_name, expected_n in EXPECTED_FEATURE_COUNTS.items():
        meta = registry.metadata[model_name]
        assert meta["n_features"] == expected_n
        assert len(meta["features"]) == expected_n
        assert meta["input_columns"] == meta["features"] + ["age", "age2"]
        expected_score_type = "decision_function" if meta["model"] == "SVM" else "predict_proba"
        assert meta["score_type"] == expected_score_type
        assert meta["positive_class"] == 1
        assert meta["classes"] == [0, 1]


@pytest.mark.parametrize("model_name", ALL_EXPECTED_MODELS)
def test_age2_auto_computation_matches_reference_inputs(
    registry: ModelRegistry, model_name: str
) -> None:
    ref_in = pd.read_csv(REFERENCE_DIR / f"{model_name}_reference_inputs.csv")
    records_without_age2 = ref_in.drop(columns=["age2"]).to_dict(orient="records")
    built_df, missing = registry.build_input_dataframe(model_name, records_without_age2)

    assert list(built_df.columns) == list(ref_in.columns)
    assert all(len(m) == 0 for m in missing)
    np.testing.assert_allclose(
        built_df.to_numpy(dtype=float),
        ref_in.to_numpy(dtype=float),
        rtol=0.0,
        atol=1e-12,
    )


# ---------------------------------------------------------------------------
# 2. Native XGBoost JSON booster parity & TreeExplainer additivity
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("model_name", NATIVE_XGB_MODELS)
def test_native_xgb_json_prediction_parity_and_shap_additivity(
    registry: ModelRegistry, model_name: str
) -> None:
    json_path = ARTIFACTS_DIR / f"{model_name}.json"
    assert json_path.exists(), f"Missing native XGBoost JSON model: {json_path}"

    report = verify_native_xgb_json_booster(
        json_path=json_path,
        transformed_csv_path=REFERENCE_DIR / f"{model_name}_reference_transformed.csv",
        predictions_csv_path=REFERENCE_DIR / f"{model_name}_reference_predictions.csv",
        threshold=float(registry.metadata[model_name]["threshold"]),
    )

    assert report["n_rows"] == 3
    assert report["n_features"] == EXPECTED_FEATURE_COUNTS[model_name]
    assert report["max_score_abs_diff"] < 1e-6, (
        f"{model_name} native JSON score diff too large: {report['max_score_abs_diff']}"
    )
    assert report["prediction_exact_match"] is True
    assert report["shap_output_scale"] == "log_odds"
    assert report["max_shap_margin_additivity_error"] < 1e-5, (
        f"{model_name} SHAP log-odds additivity error: {report['max_shap_margin_additivity_error']}"
    )
    assert report["max_shap_prob_additivity_error"] < 1e-5, (
        f"{model_name} SHAP sigmoid-prob additivity error: {report['max_shap_prob_additivity_error']}"
    )


# ---------------------------------------------------------------------------
# 3. Full fitted .joblib pipeline verification (all 8 models)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("model_name", ALL_EXPECTED_MODELS)
def test_joblib_pipeline_loaded(registry: ModelRegistry, model_name: str) -> None:
    entry = registry.get_entry(model_name)
    assert entry.artifact_path.exists(), (
        f"BLOCKER: Missing fitted joblib pipeline '{entry.artifact_path.name}' in {ARTIFACTS_DIR}. "
        "Supply the original Colab .joblib artifact (models are never retrained or fabricated)."
    )
    assert entry.status == "loaded", f"Pipeline '{model_name}' failed to load: {entry.error}"
    assert entry.pipeline is not None


@pytest.mark.parametrize("model_name", ALL_EXPECTED_MODELS)
def test_joblib_preprocessing_parity(registry: ModelRegistry, model_name: str) -> None:
    entry = registry.get_entry(model_name)
    if entry.status != "loaded":
        pytest.fail(f"Cannot verify preprocessing parity: {entry.error}")

    ref_in = pd.read_csv(REFERENCE_DIR / f"{model_name}_reference_inputs.csv")
    ref_tr = pd.read_csv(REFERENCE_DIR / f"{model_name}_reference_transformed.csv")

    records = ref_in.drop(columns=["age2"]).to_dict(orient="records")
    transformed, _, _ = registry.transform(model_name, records)

    assert transformed.shape == ref_tr.shape
    np.testing.assert_allclose(
        transformed,
        ref_tr.to_numpy(dtype=float),
        rtol=1e-6,
        atol=1e-6,
    )


@pytest.mark.parametrize("model_name", ALL_EXPECTED_MODELS)
def test_joblib_prediction_parity(registry: ModelRegistry, model_name: str) -> None:
    entry = registry.get_entry(model_name)
    if entry.status != "loaded":
        pytest.fail(f"Cannot verify prediction parity: {entry.error}")

    ref_in = pd.read_csv(REFERENCE_DIR / f"{model_name}_reference_inputs.csv")
    ref_pred = pd.read_csv(REFERENCE_DIR / f"{model_name}_reference_predictions.csv")

    # Test with age2 omitted to also verify automatic age2 = age**2 calculation end-to-end
    records = ref_in.drop(columns=["age2"]).to_dict(orient="records")
    out = registry.predict(model_name, records)

    actual_scores = np.array([r["score"] for r in out["results"]], dtype=float)
    actual_preds = np.array([r["prediction"] for r in out["results"]], dtype=int)

    np.testing.assert_allclose(
        actual_scores,
        ref_pred["score"].to_numpy(dtype=float),
        rtol=1e-6,
        atol=1e-6,
    )
    np.testing.assert_array_equal(actual_preds, ref_pred["prediction"].to_numpy(dtype=int))


@pytest.mark.parametrize("model_name", TREE_MODELS)
def test_joblib_shap_tree_explainer_additivity(
    registry: ModelRegistry, model_name: str
) -> None:
    entry = registry.get_entry(model_name)
    if entry.status != "loaded":
        pytest.fail(f"Cannot verify SHAP TreeExplainer additivity: {entry.error}")

    ref_in = pd.read_csv(REFERENCE_DIR / f"{model_name}_reference_inputs.csv")
    records = ref_in.drop(columns=["age2"]).to_dict(orient="records")
    exp = registry.explain(model_name, records, top_k=10)

    expected_scale = "probability" if registry.metadata[model_name]["model"] == "RF" else "log_odds"
    assert exp["explainer_type"] == "tree_explainer"
    assert exp["output_scale"] == expected_scale

    for row in exp["results"]:
        assert len(row["all_contributions"]) == EXPECTED_FEATURE_COUNTS[model_name]
        assert row["additivity_error"] < 1e-5, (
            f"{model_name} SHAP additivity error {row['additivity_error']} exceeds 1e-5 "
            f"(scale={expected_scale})"
        )


def test_joblib_lr_linear_additivity(registry: ModelRegistry) -> None:
    entry = registry.get_entry("lr_gaze")
    if entry.status != "loaded":
        pytest.fail(f"Cannot verify LR linear attribution additivity: {entry.error}")

    ref_in = pd.read_csv(REFERENCE_DIR / "lr_gaze_reference_inputs.csv")
    records = ref_in.drop(columns=["age2"]).to_dict(orient="records")
    exp = registry.explain("lr_gaze", records, top_k=10)

    assert exp["explainer_type"] == "linear_log_odds"
    assert exp["output_scale"] == "log_odds"
    for row in exp["results"]:
        assert row["additivity_error"] < 1e-6


# ---------------------------------------------------------------------------
# 4. FastAPI HTTP endpoint & security contract checks
# ---------------------------------------------------------------------------


def test_fastapi_health_and_models_endpoints(client: TestClient) -> None:
    health_resp = client.get("/health")
    assert health_resp.status_code == 200
    health = health_resp.json()
    assert health["expected_models"] == 8
    assert set(health["native_xgb_json_present"]) == set(NATIVE_XGB_MODELS)

    models_resp = client.get("/models")
    assert models_resp.status_code == 200
    body = models_resp.json()
    assert body["count"] == 8
    assert body["primary_models"] == list(PRIMARY_MODELS)

    detail_resp = client.get("/models/rf_combined")
    assert detail_resp.status_code == 200
    assert detail_resp.json()["n_features"] == 70

    unknown_resp = client.get("/models/nonexistent_model")
    assert unknown_resp.status_code == 404


def test_fastapi_never_fabricates_when_joblib_missing(
    client: TestClient, registry: ModelRegistry
) -> None:
    ref_in = pd.read_csv(REFERENCE_DIR / "rf_combined_reference_inputs.csv")
    record = ref_in.drop(columns=["age2"]).iloc[0].to_dict()
    resp = client.post(
        "/predict",
        json={"model_name": "rf_combined", "records": [record]},
    )
    if registry.get_entry("rf_combined").status == "loaded":
        assert resp.status_code == 200
        ref_pred = pd.read_csv(REFERENCE_DIR / "rf_combined_reference_predictions.csv")
        assert abs(resp.json()["results"][0]["score"] - float(ref_pred["score"].iloc[0])) < 1e-6
    else:
        # Must strictly fail with 503 rather than fabricating a prediction
        assert resp.status_code == 503
        assert "rf_combined.joblib" in resp.json()["detail"]


def test_fastapi_api_key_enforcement(
    monkeypatch: pytest.MonkeyPatch, registry: ModelRegistry
) -> None:
    monkeypatch.setenv("ML_SERVICE_API_KEY", "test-secret-key-123")
    secured_client = TestClient(create_app(registry=registry))

    # /health stays open for Render health probes
    assert secured_client.get("/health").status_code == 200
    # /models requires API key
    assert secured_client.get("/models").status_code == 401
    assert secured_client.get("/models", headers={"X-API-Key": "wrong-key"}).status_code == 401
    assert secured_client.get("/models", headers={"X-API-Key": "test-secret-key-123"}).status_code == 200
    assert (
        secured_client.get(
            "/models", headers={"Authorization": "Bearer test-secret-key-123"}
        ).status_code
        == 200
    )
