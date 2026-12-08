"""Core ML model registry, preprocessing, inference, and SHAP TreeExplainer service.

Loads the fitted scikit-learn / XGBoost joblib pipelines exported from the
Google Colab research notebook using the supplied ``model_components`` module
(``AgeAdjust`` and ``BalancedXGB``). Never retrains or fabricates predictions.
"""

from __future__ import annotations

import json
import math
import os
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import joblib
import numpy as np
import pandas as pd
import shap
import xgboost as xgb

# Ensure the ml-service directory is on sys.path so joblib unpickles
# model_components.AgeAdjust and model_components.BalancedXGB reliably.
SERVICE_DIR = Path(__file__).resolve().parent
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))

import model_components  # noqa: E402, F401  (required for joblib unpickling)

PRIMARY_MODELS = ("rf_combined", "xgb_behaviour")
RESEARCH_MODELS = (
    "svm_gaze",
    "lr_gaze",
    "rf_gaze",
    "xgb_gaze",
    "rf_gaze_int",
    "xgb_gaze_int",
)
ALL_EXPECTED_MODELS = PRIMARY_MODELS + RESEARCH_MODELS


class UnknownModelError(KeyError):
    """Raised when a requested model name is not defined in model_metadata.json."""


class ModelArtifactUnavailableError(RuntimeError):
    """Raised when a model's fitted .joblib pipeline is missing or failed to load."""


class InvalidInputError(ValueError):
    """Raised when input features or age are invalid."""


class ExplanationNotSupportedError(ValueError):
    """Raised when SHAP explanation is requested for an unsupported estimator (e.g. RBF SVM)."""


@dataclass
class LoadedModelEntry:
    name: str
    metadata: Dict[str, Any]
    artifact_path: Path
    pipeline: Any = None
    explainer: Any = None
    explainer_type: Optional[str] = None
    shap_output_scale: Optional[str] = None
    status: str = "missing_artifact"
    error: Optional[str] = None


def _sigmoid(x: float) -> float:
    if x >= 0:
        z = math.exp(-x)
        return 1.0 / (1.0 + z)
    z = math.exp(x)
    return z / (1.0 + z)


def _positive_class_index(pipeline: Any, positive_class: int) -> int:
    classes = list(getattr(pipeline, "classes_", [0, 1]))
    try:
        return classes.index(positive_class)
    except ValueError as exc:
        raise RuntimeError(
            f"Positive class {positive_class!r} not found in pipeline.classes_={classes!r}"
        ) from exc


class ModelRegistry:
    """Loads metadata, fitted joblib pipelines, and SHAP explainers."""

    def __init__(self, artifacts_dir: Optional[Path] = None) -> None:
        env_dir = os.environ.get("ML_ARTIFACTS_DIR")
        if artifacts_dir is not None:
            self.artifacts_dir = Path(artifacts_dir).resolve()
        elif env_dir:
            self.artifacts_dir = Path(env_dir).resolve()
        else:
            self.artifacts_dir = (SERVICE_DIR / "artifacts").resolve()

        self.metadata_path = self.artifacts_dir / "model_metadata.json"
        self.schema_path = self.artifacts_dir / "feature_schema.json"

        if not self.metadata_path.exists():
            raise FileNotFoundError(f"model_metadata.json not found at {self.metadata_path}")

        with self.metadata_path.open("r", encoding="utf-8") as fh:
            self.metadata: Dict[str, Dict[str, Any]] = json.load(fh)

        self.feature_schema: Dict[str, List[str]] = {}
        if self.schema_path.exists():
            with self.schema_path.open("r", encoding="utf-8") as fh:
                self.feature_schema = json.load(fh)

        self.checksum_manifest: Dict[str, Dict[str, Any]] = {}
        image_manifest = SERVICE_DIR / "model_checksums.json"
        candidates = (image_manifest,) if os.environ.get("ML_ENV") == "production" else (
            self.artifacts_dir / "model_checksums.json", image_manifest,
        )
        for candidate in candidates:
            if candidate.exists():
                with candidate.open("r", encoding="utf-8") as fh:
                    self.checksum_manifest = json.load(fh)
                break

        self.checksum_errors: Dict[str, str] = {}
        self.verified_artifacts: List[str] = []
        self.entries: Dict[str, LoadedModelEntry] = {}
        self._load_all_pipelines()

    def _load_all_pipelines(self) -> None:
        from verify_artifacts import verify_artifact_file

        for name, meta in self.metadata.items():
            # Strictly confine artifact resolution to artifacts_dir (no path traversal)
            if "/" in name or "\\" in name or ".." in name:
                continue
            filename = f"{name}.joblib"
            artifact_path = (self.artifacts_dir / filename).resolve()
            if not str(artifact_path).startswith(str(self.artifacts_dir) + os.sep):
                continue

            entry = LoadedModelEntry(
                name=name,
                metadata=meta,
                artifact_path=artifact_path,
            )

            model_family = meta.get("model")
            if model_family == "RF":
                entry.explainer_type = "tree_explainer"
                entry.shap_output_scale = "probability"
            elif model_family == "XGB":
                entry.explainer_type = "tree_explainer"
                entry.shap_output_scale = "log_odds"
            elif model_family == "LR":
                entry.explainer_type = "linear_log_odds"
                entry.shap_output_scale = "log_odds"
            else:
                entry.explainer_type = None
                entry.shap_output_scale = None

            if not artifact_path.exists():
                entry.status = "missing_artifact"
                entry.error = (
                    f"Fitted pipeline artifact '{filename}' not found in {self.artifacts_dir}. "
                    "Supply the exported Colab .joblib file (models are never retrained or fabricated)."
                )
                self.entries[name] = entry
                continue

            # Verify SHA-256 checksum & exact byte size before unpickling
            if filename in self.checksum_manifest:
                spec = self.checksum_manifest[filename]
                chk = verify_artifact_file(
                    artifact_path,
                    expected_sha256=str(spec["sha256"]),
                    expected_bytes=int(spec["bytes"]),
                )
                if not chk["ok"]:
                    entry.status = "checksum_mismatch"
                    entry.error = str(chk["error"])
                    self.checksum_errors[filename] = str(chk["error"])
                    self.entries[name] = entry
                    continue
                self.verified_artifacts.append(filename)

            try:
                pipeline = joblib.load(artifact_path)
                entry.pipeline = pipeline
                entry.status = "loaded"
                entry.error = None

                # Build genuine TreeExplainer for RF and XGB on the fitted final estimator
                estimator = pipeline[-1]
                if model_family == "RF":
                    entry.explainer = shap.TreeExplainer(estimator)
                elif model_family == "XGB":
                    entry.explainer = shap.TreeExplainer(estimator.get_booster())
            except Exception as exc:  # pragma: no cover - defensive load error reporting
                entry.status = "load_error"
                entry.error = f"Failed to load '{filename}': {exc}"

            self.entries[name] = entry

    def get_entry(self, model_name: str) -> LoadedModelEntry:
        if model_name not in self.entries:
            raise UnknownModelError(
                f"Unknown model '{model_name}'. Available models: {list(self.entries.keys())}"
            )
        return self.entries[model_name]

    def get_loaded_entry(self, model_name: str) -> LoadedModelEntry:
        entry = self.get_entry(model_name)
        if entry.status != "loaded" or entry.pipeline is None:
            raise ModelArtifactUnavailableError(
                entry.error or f"Model '{model_name}' pipeline is not loaded (status={entry.status})."
            )
        return entry

    def health_summary(self) -> Dict[str, Any]:
        loaded = [name for name, e in self.entries.items() if e.status == "loaded"]
        missing = [name for name, e in self.entries.items() if e.status == "missing_artifact"]
        errors = {
            name: e.error
            for name, e in self.entries.items()
            if e.status in ("load_error", "checksum_mismatch") and e.error
        }
        native_xgb_json = sorted(
            p.stem for p in self.artifacts_dir.glob("xgb_*.json") if p.is_file()
        )
        checksums_verified = (
            len(self.checksum_manifest) > 0
            and len(self.checksum_errors) == 0
            and len(self.verified_artifacts) == len(self.checksum_manifest)
        )
        ready = (
            len(loaded) == len(self.entries)
            and len(self.entries) > 0
            and (len(self.checksum_manifest) == 0 or checksums_verified)
        )
        return {
            "status": "ok" if ready else "degraded",
            "ready_for_inference": ready,
            "artifacts_dir": str(self.artifacts_dir),
            "expected_models": len(self.entries),
            "loaded_models_count": len(loaded),
            "loaded_models": loaded,
            "missing_joblib_artifacts": missing,
            "load_errors": errors,
            "checksums_verified": checksums_verified,
            "verified_artifacts_count": len(self.verified_artifacts),
            "checksum_errors": self.checksum_errors,
            "native_xgb_json_present": native_xgb_json,
            "versions": {
                "python": sys.version.split()[0],
                "numpy": np.__version__,
                "pandas": pd.__version__,
                "joblib": joblib.__version__,
                "xgboost": xgb.__version__,
                "shap": shap.__version__,
            },
        }

    def list_models_info(self) -> List[Dict[str, Any]]:
        result = []
        for name, entry in self.entries.items():
            meta = entry.metadata
            result.append(
                {
                    "name": name,
                    "role": "primary" if name in PRIMARY_MODELS else "research",
                    "model": meta["model"],
                    "feature_set": meta["feature_set"],
                    "n_features": meta["n_features"],
                    "threshold": meta["threshold"],
                    "threshold_rule": meta["threshold_rule"],
                    "positive_class": meta["positive_class"],
                    "classes": meta["classes"],
                    "score_type": meta["score_type"],
                    "pipeline_steps": meta["pipeline_steps"],
                    "training_samples": meta.get("training_samples"),
                    "training_adhd": meta.get("training_adhd"),
                    "training_controls": meta.get("training_controls"),
                    "training_purpose": meta.get("training_purpose"),
                    "loaded": entry.status == "loaded",
                    "status": entry.status,
                    "error": entry.error,
                    "shap_supported": entry.explainer_type is not None,
                    "explainer_type": entry.explainer_type,
                    "shap_output_scale": entry.shap_output_scale,
                }
            )
        return result

    def get_model_detail(self, model_name: str) -> Dict[str, Any]:
        entry = self.get_entry(model_name)
        meta = entry.metadata
        return {
            "name": entry.name,
            "role": "primary" if entry.name in PRIMARY_MODELS else "research",
            **meta,
            "loaded": entry.status == "loaded",
            "status": entry.status,
            "error": entry.error,
            "shap_supported": entry.explainer_type is not None,
            "explainer_type": entry.explainer_type,
            "shap_output_scale": entry.shap_output_scale,
        }

    def build_input_dataframe(
        self,
        model_name: str,
        records: List[Dict[str, Any]],
    ) -> Tuple[pd.DataFrame, List[List[str]]]:
        """Constructs an exact-order DataFrame matching metadata[model_name]['input_columns'].

        Automatically computes ``age2 = age ** 2`` when ``age2`` is omitted, and validates
        consistency if both ``age`` and ``age2`` are supplied. Missing feature columns
        are populated with ``np.nan`` so the fitted pipeline's ``SimpleImputer`` handles them.
        """
        entry = self.get_entry(model_name)
        meta = entry.metadata
        input_columns: List[str] = meta["input_columns"]
        feature_columns: List[str] = meta["features"]

        if not records:
            raise InvalidInputError("At least one input record is required.")

        rows: List[Dict[str, float]] = []
        missing_per_row: List[List[str]] = []

        for idx, rec in enumerate(records):
            if "age" not in rec or rec["age"] is None:
                raise InvalidInputError(f"Record {idx} is missing required field 'age'.")

            try:
                age_val = float(rec["age"])
            except (TypeError, ValueError) as exc:
                raise InvalidInputError(f"Record {idx} has non-numeric 'age': {rec['age']!r}") from exc

            if not math.isfinite(age_val) or age_val <= 0 or age_val > 120:
                raise InvalidInputError(f"Record {idx} has invalid 'age': {age_val}")

            computed_age2 = age_val * age_val
            if "age2" in rec and rec["age2"] is not None:
                try:
                    provided_age2 = float(rec["age2"])
                except (TypeError, ValueError) as exc:
                    raise InvalidInputError(
                        f"Record {idx} has non-numeric 'age2': {rec['age2']!r}"
                    ) from exc
                if not math.isfinite(provided_age2):
                    raise InvalidInputError(f"Record {idx} has non-finite 'age2'.")
                if abs(provided_age2 - computed_age2) > 1e-4:
                    raise InvalidInputError(
                        f"Record {idx} has inconsistent 'age2'={provided_age2} for 'age'={age_val} "
                        f"(expected {computed_age2})."
                    )
                age2_val = provided_age2
            else:
                age2_val = computed_age2

            row_dict: Dict[str, float] = {}
            missing_cols: List[str] = []
            for col in feature_columns:
                raw_val = rec.get(col, None)
                if raw_val is None or (isinstance(raw_val, float) and math.isnan(raw_val)):
                    row_dict[col] = np.nan
                    missing_cols.append(col)
                else:
                    try:
                        fval = float(raw_val)
                    except (TypeError, ValueError) as exc:
                        raise InvalidInputError(
                            f"Record {idx} feature '{col}' is non-numeric: {raw_val!r}"
                        ) from exc
                    if not math.isfinite(fval):
                        raise InvalidInputError(
                            f"Record {idx} feature '{col}' must be finite (got {raw_val!r})."
                        )
                    row_dict[col] = fval

            row_dict["age"] = age_val
            row_dict["age2"] = age2_val
            rows.append(row_dict)
            missing_per_row.append(missing_cols)

        df = pd.DataFrame(rows, columns=input_columns)
        return df, missing_per_row

    def transform(
        self,
        model_name: str,
        records: List[Dict[str, Any]],
    ) -> Tuple[np.ndarray, pd.DataFrame, List[List[str]]]:
        entry = self.get_loaded_entry(model_name)
        df, missing_per_row = self.build_input_dataframe(model_name, records)
        transformed = np.asarray(entry.pipeline[:-1].transform(df), dtype=float)
        return transformed, df, missing_per_row

    def predict(
        self,
        model_name: str,
        records: List[Dict[str, Any]],
        include_transformed: bool = False,
    ) -> Dict[str, Any]:
        entry = self.get_loaded_entry(model_name)
        meta = entry.metadata
        transformed, df, missing_per_row = self.transform(model_name, records)

        pipeline = entry.pipeline
        score_type: str = meta["score_type"]
        threshold: float = float(meta["threshold"])
        positive_class: int = int(meta["positive_class"])
        classes: List[int] = [int(c) for c in meta["classes"]]
        negative_class: int = next(c for c in classes if c != positive_class)

        if score_type == "decision_function":
            scores = np.asarray(pipeline.decision_function(df), dtype=float).reshape(-1)
        elif score_type == "predict_proba":
            pos_idx = _positive_class_index(pipeline, positive_class)
            probs = np.asarray(pipeline.predict_proba(df), dtype=float)
            scores = probs[:, pos_idx]
        else:
            raise RuntimeError(f"Unsupported score_type '{score_type}' for model '{model_name}'.")

        predictions_out: List[Dict[str, Any]] = []
        feature_names: List[str] = meta["features"]

        for i in range(len(df)):
            score_val = float(scores[i])
            pred_class = positive_class if score_val >= threshold else negative_class
            item: Dict[str, Any] = {
                "score": score_val,
                "score_type": score_type,
                "threshold": threshold,
                "threshold_rule": meta["threshold_rule"],
                "prediction": int(pred_class),
                "predicted_label": "ADHD" if pred_class == positive_class else "Control",
                "positive_class": positive_class,
                "missing_features_imputed_count": len(missing_per_row[i]),
                "missing_features_imputed": missing_per_row[i],
            }
            if score_type == "predict_proba":
                item["probability_adhd"] = score_val
            if include_transformed:
                item["transformed_features"] = {
                    feat: float(transformed[i, j]) for j, feat in enumerate(feature_names)
                }
            predictions_out.append(item)

        return {
            "model_name": model_name,
            "model_family": meta["model"],
            "feature_set": meta["feature_set"],
            "n_features": meta["n_features"],
            "score_type": score_type,
            "threshold": threshold,
            "results": predictions_out,
        }

    def explain(
        self,
        model_name: str,
        records: List[Dict[str, Any]],
        top_k: int = 15,
    ) -> Dict[str, Any]:
        entry = self.get_loaded_entry(model_name)
        meta = entry.metadata
        model_family: str = meta["model"]
        feature_names: List[str] = meta["features"]
        positive_class: int = int(meta["positive_class"])

        if entry.explainer_type is None:
            raise ExplanationNotSupportedError(
                f"Model '{model_name}' ({model_family}) does not support TreeExplainer or exact linear attribution. "
                "Use an RF, XGB, or LR model for exact SHAP attributions."
            )

        transformed, df, _ = self.transform(model_name, records)
        estimator = entry.pipeline[-1]
        pos_idx = _positive_class_index(entry.pipeline, positive_class)

        if model_family == "RF":
            raw_shap = entry.explainer.shap_values(transformed)
            if isinstance(raw_shap, list):
                shap_matrix = np.asarray(raw_shap[pos_idx], dtype=float)
            else:
                arr = np.asarray(raw_shap, dtype=float)
                if arr.ndim == 3:
                    shap_matrix = arr[:, :, pos_idx]
                else:
                    shap_matrix = arr

            ev_raw = np.asarray(entry.explainer.expected_value, dtype=float).reshape(-1)
            base_value = float(ev_raw[pos_idx] if len(ev_raw) > 1 else ev_raw[0])
            model_outputs = np.asarray(estimator.predict_proba(transformed), dtype=float)[:, pos_idx]
            probabilities = model_outputs
            output_scale = "probability"

        elif model_family == "XGB":
            booster = estimator.get_booster()
            shap_matrix = np.asarray(entry.explainer.shap_values(transformed), dtype=float)
            if shap_matrix.ndim == 1:
                shap_matrix = shap_matrix.reshape(1, -1)
            ev_raw = np.asarray(entry.explainer.expected_value, dtype=float).reshape(-1)
            base_value = float(ev_raw[0])
            dmat = xgb.DMatrix(transformed)
            model_outputs = np.asarray(booster.predict(dmat, output_margin=True), dtype=float).reshape(-1)
            probabilities = np.asarray(booster.predict(dmat), dtype=float).reshape(-1)
            output_scale = "log_odds"

        elif model_family == "LR":
            coef = np.asarray(estimator.coef_, dtype=float).reshape(-1)
            intercept = float(np.asarray(estimator.intercept_, dtype=float).reshape(-1)[0])
            shap_matrix = transformed * coef[np.newaxis, :]
            base_value = intercept
            model_outputs = np.asarray(estimator.decision_function(transformed), dtype=float).reshape(-1)
            probabilities = np.asarray(estimator.predict_proba(transformed), dtype=float)[:, pos_idx]
            output_scale = "log_odds"
        else:
            raise ExplanationNotSupportedError(f"Unsupported model family for explain(): {model_family}")

        explanations_out: List[Dict[str, Any]] = []
        k = max(1, min(int(top_k), len(feature_names)))

        for i in range(len(df)):
            sv = shap_matrix[i]
            shap_sum = float(np.sum(sv))
            reconstructed = float(base_value + shap_sum)
            target_output = float(model_outputs[i])
            additivity_error = abs(reconstructed - target_output)

            contributions = []
            for j, feat in enumerate(feature_names):
                val = float(sv[j])
                raw_input_val = df.iloc[i][feat]
                contributions.append(
                    {
                        "feature": feat,
                        "shap_value": val,
                        "abs_shap_value": abs(val),
                        "direction": "ADHD" if val >= 0 else "Control",
                        "raw_value": None if pd.isna(raw_input_val) else float(raw_input_val),
                        "transformed_value": float(transformed[i, j]),
                    }
                )

            ranked = sorted(contributions, key=lambda c: c["abs_shap_value"], reverse=True)
            explanations_out.append(
                {
                    "explainer_type": entry.explainer_type,
                    "output_scale": output_scale,
                    "base_value": base_value,
                    "shap_sum": shap_sum,
                    "reconstructed_output": reconstructed,
                    "model_output_on_shap_scale": target_output,
                    "additivity_error": additivity_error,
                    "probability_adhd": float(probabilities[i]),
                    "top_contributions": ranked[:k],
                    "all_contributions": contributions,
                }
            )

        return {
            "model_name": model_name,
            "model_family": model_family,
            "feature_set": meta["feature_set"],
            "n_features": meta["n_features"],
            "explainer_type": entry.explainer_type,
            "output_scale": output_scale,
            "results": explanations_out,
        }

    def predict_and_explain(
        self,
        model_name: str,
        records: List[Dict[str, Any]],
        top_k: int = 15,
        include_transformed: bool = False,
    ) -> Dict[str, Any]:
        pred = self.predict(model_name, records, include_transformed=include_transformed)
        entry = self.get_entry(model_name)
        if entry.explainer_type is None:
            return {
                **pred,
                "explanation_supported": False,
                "explanation_note": (
                    f"Model '{model_name}' ({entry.metadata['model']}) does not support TreeExplainer."
                ),
                "explanations": None,
            }
        exp = self.explain(model_name, records, top_k=top_k)
        return {
            **pred,
            "explanation_supported": True,
            "explainer_type": exp["explainer_type"],
            "output_scale": exp["output_scale"],
            "explanations": exp["results"],
        }


def verify_native_xgb_json_booster(
    json_path: Path,
    transformed_csv_path: Path,
    predictions_csv_path: Path,
    threshold: float,
) -> Dict[str, Any]:
    """Verifies a native XGBoost JSON booster directly on reference transformed inputs.

    Used in Stage 2 verification alongside full .joblib pipeline verification.
    """
    booster = xgb.Booster()
    booster.load_model(str(json_path))

    X_tr = pd.read_csv(transformed_csv_path).to_numpy(dtype=float)
    ref_df = pd.read_csv(predictions_csv_path)
    ref_scores = ref_df["score"].to_numpy(dtype=float)
    ref_preds = ref_df["prediction"].to_numpy(dtype=int)

    dmat = xgb.DMatrix(X_tr)
    probs = np.asarray(booster.predict(dmat), dtype=float).reshape(-1)
    margins = np.asarray(booster.predict(dmat, output_margin=True), dtype=float).reshape(-1)
    preds = (probs >= threshold).astype(int)

    explainer = shap.TreeExplainer(booster)
    shap_values = np.asarray(explainer.shap_values(X_tr), dtype=float)
    base_value = float(np.asarray(explainer.expected_value, dtype=float).reshape(-1)[0])
    reconstructed_margins = base_value + shap_values.sum(axis=1)
    reconstructed_probs = np.array([_sigmoid(float(m)) for m in reconstructed_margins], dtype=float)

    return {
        "n_rows": int(len(X_tr)),
        "n_features": int(X_tr.shape[1]),
        "max_score_abs_diff": float(np.max(np.abs(probs - ref_scores))),
        "prediction_exact_match": bool(np.array_equal(preds, ref_preds)),
        "shap_output_scale": "log_odds",
        "shap_base_value": base_value,
        "max_shap_margin_additivity_error": float(np.max(np.abs(reconstructed_margins - margins))),
        "max_shap_prob_additivity_error": float(np.max(np.abs(reconstructed_probs - probs))),
    }
