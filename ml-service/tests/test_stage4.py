"""Stage 4 verification test suite:
- Original feature_extraction.py parity (zero discrepancy vs folder-based extract_participant)
- 14x47 BALLADEER grid coordinate mapping & timestamp unit handling
- 4-block Robots and 3-level (1, 6, 11) Slackline behavioral aggregation without silent zero-filling
- Exact original SQI & explicit live-webcam sampling-frequency adaptation disclosure
- Reproducible raw-sample degradation (random sample loss & 2-second segment loss)
- Feature recomputation, actual prediction deltas & genuine SHAP additivity across RF/XGB gaze & gaze+int models
- Strict compatibility validation blocking unsupported/incomplete live recordings
- End-to-end assessment-to-inference workflow via FastAPI endpoints
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Dict, List

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

ML_SERVICE_DIR = Path(__file__).resolve().parents[1]
if str(ML_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_SERVICE_DIR))

import feature_extraction as fx
from app import create_app
from service import ModelRegistry
import stage4_pipeline as s4


@pytest.fixture(scope="module")
def registry() -> ModelRegistry:
    return ModelRegistry(artifacts_dir=ML_SERVICE_DIR / "artifacts")


@pytest.fixture(scope="module")
def client(registry: ModelRegistry) -> TestClient:
    return TestClient(create_app(registry=registry))


def _make_full_synthetic_assessment():
    """Return synthetic 60 Hz gaze, 4 Robots blocks, maxBots, and Slackline L1/L6/L11 events."""
    _, gaze_df = s4.get_synthetic_recordings_catalog()["synth_balladeer_steady_12y"]
    gaze_samples = [
        {"t": float(r.t), "col": int(r.col), "row": int(r.row), "valid": True}
        for r in gaze_df.itertuples(index=False)
    ]
    robots_blocks = [
        {"block": 1, "speed": 18.5, "omissions": 1, "commissions": 0},
        {"block": 2, "speed": 20.0, "omissions": 2, "commissions": 1},
        {"block": 3, "speed": 19.2, "omissions": 1, "commissions": 1},
        {"block": 4, "speed": 21.1, "omissions": 0, "commissions": 2},
    ]
    robots_max_bots = [18, 20, 21, 19, 22, 24, 20, 19, 23, 21, 20, 22, 25, 21]
    slackline_events: List[Dict] = []
    t_acc = 1.0
    for lvl in (1, 6, 11):
        for i in range(18):
            is_target = i % 3 != 0
            if is_target:
                reacted = i != 15  # 1 omission per level
                correct = reacted
                rt = 0.78 + 0.03 * lvl + 0.01 * i if reacted else 0.0
                focus = i % 5 != 0
                slackline_events.append(
                    {
                        "level": lvl,
                        "reacted": reacted,
                        "correct": correct,
                        "duplicated": False,
                        "rt": rt,
                        "flags": [1],
                        "focus": focus,
                        "time": t_acc,
                    }
                )
                if i == 4:
                    # Explicit duplicated press
                    slackline_events.append(
                        {
                            "level": lvl,
                            "reacted": True,
                            "correct": True,
                            "duplicated": True,
                            "rt": rt + 0.12,
                            "flags": [1],
                            "focus": True,
                            "time": t_acc + 0.12,
                        }
                    )
            else:
                # Distractor / noflag press on i == 6
                if i == 6:
                    slackline_events.append(
                        {
                            "level": lvl,
                            "reacted": True,
                            "correct": False,
                            "duplicated": False,
                            "rt": 0.62,
                            "flags": [-1],
                            "focus": False,
                            "time": t_acc,
                        }
                    )
            t_acc += 1.6
    return gaze_df, gaze_samples, robots_blocks, robots_max_bots, slackline_events


def test_original_feature_extraction_exact_parity_with_extract_participant(
    tmp_path: Path, registry: ModelRegistry
):
    """Writing a canonical BALLADEER folder and calling feature_extraction.extract_participant()
    must match stage4_pipeline.extract_assessment_pipeline() to 1e-12 across every single feature.
    """
    gaze_df, gaze_samples, robots_blocks, robots_max_bots, slackline_events = (
        _make_full_synthetic_assessment()
    )

    # Create canonical BALLADEER folder hierarchy
    rb_dir = tmp_path / "AttentionRobotsDesktop" / "run1"
    rb_dir.mkdir(parents=True)
    eye_df = pd.DataFrame(
        {
            "timeChecked": gaze_df["t"],
            "looked_col": gaze_df["col"],
            "looked_row": gaze_df["row"],
            "weight": 1.0,
        }
    )
    eye_df.to_csv(rb_dir / "P0_EYE_TRACKING_DATA_1.csv", index=False)

    game_row = {"maxBots": str(robots_max_bots)}
    for b in robots_blocks:
        idx = b["block"]
        game_row[f"velocidadTrabajoBloque{idx}"] = b["speed"]
        game_row[f"omisionBloque{idx}"] = b["omissions"]
        game_row[f"comisionBloque{idx}"] = b["commissions"]
    pd.DataFrame([game_row]).to_csv(rb_dir / "P0_GAME_DATA_1.csv", index=False)

    for lvl in (1, 6, 11):
        sl_dir = tmp_path / f"SlacklineLvl{lvl}" / "run1"
        sl_dir.mkdir(parents=True)
        lvl_ev = [e for e in slackline_events if e["level"] == lvl]
        payload = {
            "reactionOrOmission": [
                {
                    "reacted": str(e["reacted"]),
                    "correct": str(e["correct"]),
                    "duplicated": str(e["duplicated"]),
                    "reactionTime": str(e["rt"]),
                    "flagType": e["flags"],
                    "focus": "Target" if e["focus"] else "Other",
                    "generalTime": str(e["time"]),
                }
                for e in lvl_ev
            ]
        }
        pd.DataFrame([{"value": repr(payload)}]).to_csv(
            sl_dir / f"P0_TAGS_{lvl}.csv", index=False
        )

    expected = fx.extract_participant(str(tmp_path))

    result = s4.extract_assessment_pipeline(
        registry=registry,
        age=12.0,
        gaze_samples=gaze_samples,
        robots_blocks=robots_blocks,
        robots_max_bots=robots_max_bots,
        slackline_events=slackline_events,
        timestamp_unit="seconds",
        sampling_hz=60.0,
        acquisition_source="synthetic_balladeer_60hz",
        task_protocol="balladeer-battery",
        run_inference=False,
    )

    combined_actual = {
        **result["quality"]["original_research_sqi"],
        **result["extracted_features"],
    }

    for key, exp_val in expected.items():
        assert key in combined_actual, f"Missing extracted feature '{key}'"
        act_val = combined_actual[key]
        if pd.isna(exp_val):
            assert act_val is None or pd.isna(act_val), f"{key}: expected NaN/None, got {act_val}"
        else:
            assert np.isclose(float(act_val), float(exp_val), atol=1e-12, rtol=1e-12), (
                f"Parity mismatch on {key}: expected={exp_val}, actual={act_val}"
            )


def test_grid_coordinate_mapping_and_timestamp_units():
    assert s4.map_normalized_to_balladeer_grid(0.0, 0.0) == (0, 0)
    assert s4.map_normalized_to_balladeer_grid(1.0, 1.0) == (46, 13)
    assert s4.map_normalized_to_balladeer_grid(0.5, 0.5) == (23, 7)
    # Out-of-bounds values clamp cleanly to [0, 46] x [0, 13]
    assert s4.map_normalized_to_balladeer_grid(-0.2, 1.5) == (0, 13)

    ms_samples = [
        {"t": 200, "x": 0.5, "y": 0.5, "valid": True},
        {"t": 100, "x": 0.0, "y": 0.0, "valid": True},
        {"t": 100, "x": 0.0, "y": 0.0, "valid": True},  # duplicate
        {"t": 300, "x": 0.9, "y": 0.9, "valid": False},  # invalid dropped
    ]
    df = s4.normalize_gaze_samples_to_df(ms_samples, timestamp_unit="milliseconds")
    assert len(df) == 2
    assert list(df["t"]) == [0.1, 0.2]
    assert list(df["col"]) == [0, 23]
    assert list(df["row"]) == [0, 7]


def test_behavioral_aggregation_never_silently_zero_fills_missing_blocks():
    partial_blocks = [
        {"block": 1, "speed": 18.0, "omissions": 1, "commissions": 0},
        {"block": 2, "speed": 20.0, "omissions": 2, "commissions": 1},
    ]
    feats = s4.robots_behaviour_features_from_blocks(partial_blocks)
    assert feats["beh_rb_speed_b1"] == 18.0
    assert feats["beh_rb_speed_b2"] == 20.0
    # Missing blocks 3 & 4 and aggregate slopes MUST NOT be fabricated or zero-filled
    assert "beh_rb_speed_b3" not in feats
    assert "beh_rb_speed_b4" not in feats
    assert "beh_rb_speed_mean" not in feats
    assert "beh_rb_speed_slope" not in feats
    assert "beh_rb_omissions_total" not in feats


def test_sqi_exact_formula_and_webcam_frequency_adaptation():
    # Exact 60 Hz recording spanning 279 s with one exact 10 s gap
    t1 = np.arange(0.0, 100.0, 1.0 / 60.0)
    t2 = np.arange(110.0, 279.0, 1.0 / 60.0)
    t_all = np.concatenate([t1, t2])
    df_60 = pd.DataFrame({"t": t_all, "col": 5, "row": 3})

    q_60 = s4.compute_quality_with_adaptation(df_60, sampling_hz=60.0, acquisition_source="balladeer_60hz")
    orig = q_60["original_research_sqi"]
    assert q_60["mode"] == "balladeer_original_60hz"
    assert q_60["is_balladeer_hardware_equivalent"] is True
    assert q_60["webcam_adapted_sqi"] is None
    assert orig["q_n_gaps"] == 1
    assert np.isclose(orig["q_longest_gap_s"], 10.0 + 1.0 / 60.0, atol=0.03)
    expected_sqi = (
        (1 / 3) * orig["q_valid_ratio"]
        + (1 / 3) * orig["q_completion"]
        + (1 / 3) * (1.0 - min(orig["q_longest_gap_s"] / 60.0, 1.0))
    )
    assert np.isclose(orig["q_SQI"], expected_sqi, atol=1e-9)
    assert orig["q_usable_gaze"] == 1

    # Live 20 Hz webcam recording (dt = 0.05 s) must explicitly report adaptation & non-equivalence
    df_20 = pd.DataFrame({"t": np.arange(0.0, 90.0, 0.05), "col": 5, "row": 3})
    q_20 = s4.compute_quality_with_adaptation(
        df_20, sampling_hz=20.0, acquisition_source="live_webcam", nominal_duration_s=90.0
    )
    assert q_20["mode"] == "live_webcam_unvalidated"
    assert q_20["is_balladeer_hardware_equivalent"] is False
    assert q_20["webcam_adapted_sqi"] is not None
    assert q_20["webcam_adapted_sqi"]["adapted_gap_threshold_s"] > fx.GAP_S
    assert np.isclose(q_20["effective_sampling_hz"], 20.0, atol=0.5)
    assert q_20["webcam_adapted_sqi"]["q_valid_s"] > q_20["original_research_sqi"]["q_valid_s"]


def test_reproducible_raw_sample_degradation_random_and_2s_segment():
    _, orig_df = s4.get_synthetic_recordings_catalog()["synth_balladeer_variable_10y"]

    # 0% loss returns exact copy
    zero_deg = s4.degrade_gaze_samples(orig_df, kind="random", level=0.0, seed=42)
    pd.testing.assert_frame_equal(orig_df.reset_index(drop=True), zero_deg)

    # Identical seed produces byte-identical output for both random and 2-second segment removal
    for kind in ("random", "segment"):
        d1 = s4.degrade_gaze_samples(orig_df, kind=kind, level=0.4, seg_s=2.0, seed=77)
        d2 = s4.degrade_gaze_samples(orig_df, kind=kind, level=0.4, seg_s=2.0, seed=77)
        d3 = s4.degrade_gaze_samples(orig_df, kind=kind, level=0.4, seg_s=2.0, seed=78)
        pd.testing.assert_frame_equal(d1, d2)
        assert not d1["t"].equals(d3["t"])
        removed_frac = 1.0 - len(d1) / len(orig_df)
        assert 0.32 <= removed_frac <= 0.48

    # 2-second segment removal must introduce gaps >= 2.0 s
    seg_deg = s4.degrade_gaze_samples(orig_df, kind="segment", level=0.4, seg_s=2.0, seed=7)
    seg_int = fx.interruption_features(seg_deg)
    assert seg_int["int_gap_max_s"] >= 2.0
    assert seg_int["int_long_gap_ratio"] > 0.0


@pytest.mark.parametrize("loss_kind", ["random", "segment"])
def test_degrade_and_evaluate_recomputes_features_predictions_and_shap_without_fabricated_auc(
    client: TestClient, loss_kind: str
):
    resp = client.post(
        "/degrade-and-evaluate",
        json={
            "age": 10,
            "loss_kind": loss_kind,
            "loss_pct": 60,
            "seed": 11,
            "seg_s": 2.0,
            "recording_id": "synth_balladeer_variable_10y",
            "models": ["rf_gaze", "rf_gaze_int", "xgb_gaze", "xgb_gaze_int"],
            "top_k": 8,
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()

    # Never fabricate ROC-AUC or population metrics from individual recordings
    serialized_lower = json.dumps(body).lower()
    assert '"roc_auc"' not in serialized_lower
    assert '"balanced_accuracy"' not in serialized_lower

    # SQI must decrease under 60% sample loss
    assert body["quality"]["degraded"]["q_SQI"] < body["quality"]["baseline"]["q_SQI"]
    assert body["visualization"]["samples_removed"] > 0
    assert 50.0 <= body["visualization"]["actual_removed_pct"] <= 70.0

    # Recomputed features must actually change
    deltas = {d["feature"]: d for d in body["feature_deltas"]}
    assert deltas["int_gap_time_share"]["degraded"] > deltas["int_gap_time_share"]["baseline"]

    # All 4 models must return real predictions + additive TreeExplainer SHAP + non-zero shifts
    any_score_changed = False
    for model_key in ("rf_gaze", "rf_gaze_int", "xgb_gaze", "xgb_gaze_int"):
        mc = body["models"][model_key]
        assert mc["baseline"]["shap_additivity_error"] < 1e-4
        assert mc["degraded"]["shap_additivity_error"] < 1e-4
        assert len(mc["top_shap_shifts"]) > 0
        if abs(mc["score_delta"]) > 1e-6:
            any_score_changed = True
    assert any_score_changed, "Expected actual model prediction shifts under 60% raw-sample removal"


def test_incompatible_and_missing_inputs_block_unsupported_predictions(client: TestClient):
    # 1. Too short (< 30 s valid gaze) -> blocked
    short_samples = [{"t": i / 60.0, "col": i % 10, "row": 1, "valid": True} for i in range(300)]  # 5 s
    r_short = client.post(
        "/extract-features",
        json={
            "age": 11,
            "gaze_samples": short_samples,
            "sampling_hz": 60.0,
            "acquisition_source": "balladeer_60hz",
            "task_protocol": "attention-robots",
            "target_model": "rf_gaze",
            "companion_model": None,
            "run_inference": True,
        },
    )
    assert r_short.status_code == 200
    d_short = r_short.json()
    assert d_short["compatibility"]["compatible"] is False
    assert d_short["inference"] is None
    assert any("30 s" in msg for msg in d_short["compatibility"]["blocking_reasons"])

    # 2. Abbreviated quick demo -> blocked even with valid samples
    _, gaze_samples, robots_blocks, max_bots, sl_events = _make_full_synthetic_assessment()
    r_demo = client.post(
        "/extract-features",
        json={
            "age": 11,
            "gaze_samples": gaze_samples[:3000],
            "robots_blocks": robots_blocks,
            "robots_max_bots": max_bots,
            "slackline_events": sl_events,
            "sampling_hz": 60.0,
            "acquisition_source": "live_webcam",
            "task_protocol": "balladeer-battery",
            "abbreviated_demo": True,
            "target_model": "rf_combined",
            "run_inference": True,
        },
    )
    assert r_demo.status_code == 200
    assert r_demo.json()["compatibility"]["compatible"] is False
    assert r_demo.json()["inference"] is None

    # 3. Cursor demo -> blocked
    r_cursor = client.post(
        "/extract-features",
        json={
            "age": 11,
            "gaze_samples": gaze_samples,
            "robots_blocks": robots_blocks,
            "robots_max_bots": max_bots,
            "slackline_events": sl_events,
            "sampling_hz": 60.0,
            "acquisition_source": "cursor_demo",
            "task_protocol": "balladeer-battery",
            "target_model": "rf_combined",
            "run_inference": True,
        },
    )
    assert r_cursor.status_code == 200
    assert r_cursor.json()["compatibility"]["compatible"] is False
    assert r_cursor.json()["inference"] is None

    # 4. Incomplete Robots blocks (<4) for rf_combined -> blocked (no zero-fill)
    r_inc = client.post(
        "/extract-features",
        json={
            "age": 11,
            "gaze_samples": gaze_samples,
            "robots_blocks": robots_blocks[:2],
            "slackline_events": sl_events,
            "sampling_hz": 60.0,
            "acquisition_source": "synthetic_balladeer_60hz",
            "task_protocol": "balladeer-battery",
            "target_model": "rf_combined",
            "run_inference": True,
        },
    )
    assert r_inc.status_code == 200
    d_inc = r_inc.json()
    assert d_inc["compatibility"]["compatible"] is False
    assert d_inc["inference"] is None
    assert "beh_rb_speed_b3" not in d_inc["extracted_features"]


def test_complete_assessment_to_inference_workflow_and_demo_privacy(client: TestClient):
    _, gaze_samples, robots_blocks, max_bots, sl_events = _make_full_synthetic_assessment()
    resp = client.post(
        "/extract-features",
        json={
            "age": 12,
            "gaze_samples": gaze_samples,
            "robots_blocks": robots_blocks,
            "robots_max_bots": max_bots,
            "slackline_events": sl_events,
            "timestamp_unit": "seconds",
            "sampling_hz": 60.0,
            "acquisition_source": "synthetic_balladeer_60hz",
            "task_protocol": "balladeer-battery",
            "target_model": "rf_combined",
            "companion_model": "xgb_behaviour",
            "run_inference": True,
            "top_k": 10,
        },
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["compatibility"]["compatible"] is True
    assert data["compatibility"]["feature_coverage_ratio"] == 1.0
    assert data["inference"] is not None
    assert data["companion_inference"] is not None
    assert data["inference"]["explanations"][0]["additivity_error"] < 1e-4
    assert data["companion_inference"]["explanations"][0]["additivity_error"] < 1e-4

    # Verify protocol-spec and privacy-safe demo-recordings endpoints
    spec_resp = client.get("/protocol-spec")
    assert spec_resp.status_code == 200
    assert spec_resp.json()["interruption_threshold_s"] == 0.10
    assert spec_resp.json()["slackline"]["required_levels"] == [1, 6, 11]

    demos_resp = client.get("/demo-recordings")
    assert demos_resp.status_code == 200
    demos = demos_resp.json()
    assert len(demos["synthetic_gaze_recordings"]) == 3
    assert len(demos["authorized_reference_profiles"]) == 3
    # Ensure no private participant IDs (UBxxxx) appear anywhere in demo payload
    assert "UB0" not in json.dumps(demos)
