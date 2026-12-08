"""Stage 4 authoritative scientific feature extraction, SQI, compatibility validation,
and genuine raw-sample degradation laboratory for Turtle-Watch Studio.

Reuses ml-service/feature_extraction.py directly as the single authoritative scientific
implementation — never approximates missing features or silently substitutes zeros.
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np
import pandas as pd

import feature_extraction as fx
from service import InvalidInputError, ModelRegistry


BALLADEER_PROTOCOL_SPEC: Dict[str, Any] = {
    "protocol_name": "BALLADEER Attention Screening Protocol (Robots + Slackline)",
    "gaze_sampling_hz": fx.FS,
    "nominal_duration_s": fx.NOMINAL_S,
    "interruption_threshold_s": fx.GAP_S,
    "short_gap_threshold_s": fx.SHORT_GAP_S,
    "long_gap_threshold_s": fx.LONG_GAP_S,
    "min_valid_gaze_s": fx.MIN_VALID_S,
    "robots_grid": {
        "rows": 14,
        "cols": 47,
        "row_index_range": [0, 13],
        "col_index_range": [0, 46],
        "behavioral_blocks": [1, 2, 3, 4],
        "quarters": 4,
        "quarter_duration_s": fx.NOMINAL_S / 4.0,
    },
    "slackline": {
        "required_levels": [1, 6, 11],
        "event_fields": ["level", "reacted", "correct", "duplicated", "rt", "flags", "focus", "time"],
        "rt_units": "seconds",
        "noflag_code": [-1],
    },
    "timestamp_units": "seconds",
    "sqi_formula": {
        "equation": "SQI = (1/3)*q_valid_ratio + (1/3)*q_completion + (1/3)*s_stab",
        "q_valid_ratio": "min((n_samples / 60.0) / 279.0, 1.0)",
        "q_completion": "min(max(t) / 279.0, 1.0)",
        "s_stab": "1.0 - min(q_longest_gap_s / 60.0, 1.0)",
        "weights": [1 / 3, 1 / 3, 1 / 3],
    },
    "training_age_range": [6, 18],
    "degradation_models": ["rf_gaze", "rf_gaze_int", "xgb_gaze", "xgb_gaze_int"],
    "degradation_segment_s": 2.0,
}

DEGRADATION_MODEL_KEYS: Tuple[str, ...] = ("rf_gaze", "rf_gaze_int", "xgb_gaze", "xgb_gaze_int")

# Cache for deterministic synthetic BALLADEER-compatible 60 Hz recordings
_SYNTHETIC_RECORDINGS_CACHE: Dict[str, Tuple[Dict[str, Any], pd.DataFrame]] = {}


def _clean_json_number(val: Any) -> Optional[float]:
    if val is None:
        return None
    if isinstance(val, (bool, np.bool_)):
        return float(int(val))
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(f):
        return None
    return f


def _clean_dict(d: Dict[str, Any]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for k, v in d.items():
        if isinstance(v, (int, np.integer)) and not isinstance(v, bool):
            out[k] = int(v)
        elif isinstance(v, (float, np.floating)):
            out[k] = float(v) if math.isfinite(float(v)) else None
        elif isinstance(v, (bool, np.bool_)):
            out[k] = bool(v)
        else:
            out[k] = v
    return out


def map_normalized_to_balladeer_grid(
    x: float,
    y: float,
    cols: int = 47,
    rows: int = 14,
) -> Tuple[int, int]:
    """Deterministically map normalized [0, 1] viewport coordinates onto the 14x47 BALLADEER grid."""
    if not (math.isfinite(x) and math.isfinite(y)):
        raise InvalidInputError("Gaze coordinates x and y must be finite numbers.")
    cx = min(max(float(x), 0.0), 1.0)
    cy = min(max(float(y), 0.0), 1.0)
    col = min(cols - 1, max(0, int(math.floor(cx * cols))))
    row = min(rows - 1, max(0, int(math.floor(cy * rows))))
    return col, row


def normalize_gaze_samples_to_df(
    samples: Sequence[Dict[str, Any]],
    timestamp_unit: str = "seconds",
) -> pd.DataFrame:
    """Convert raw gaze sample dictionaries into the exact DataFrame schema (t, col, row)
    required by feature_extraction.py (sorted, deduplicated on t, invalid/NaN rows dropped).

    Supports either direct integer (col, row) or normalized (x, y) mapped to 14x47 grid.
    """
    if timestamp_unit not in ("seconds", "milliseconds"):
        raise InvalidInputError("timestamp_unit must be 'seconds' or 'milliseconds'.")

    rows: List[Tuple[float, int, int]] = []
    scale = 1.0 / 1000.0 if timestamp_unit == "milliseconds" else 1.0

    for item in samples:
        if not isinstance(item, dict):
            continue
        if item.get("valid") is False:
            continue
        t_raw = item.get("t", item.get("timeChecked"))
        if t_raw is None:
            continue
        try:
            t_val = float(t_raw) * scale
        except (TypeError, ValueError):
            continue
        if not math.isfinite(t_val) or t_val < 0:
            continue

        col_raw = item.get("col", item.get("looked_col", item.get("roiCol")))
        row_raw = item.get("row", item.get("looked_row", item.get("roiRow")))

        if col_raw is not None and row_raw is not None:
            try:
                c_f = float(col_raw)
                r_f = float(row_raw)
            except (TypeError, ValueError):
                continue
            if not (math.isfinite(c_f) and math.isfinite(r_f)):
                continue
            col_i = min(46, max(0, int(round(c_f))))
            row_i = min(13, max(0, int(round(r_f))))
        elif item.get("x") is not None and item.get("y") is not None:
            try:
                col_i, row_i = map_normalized_to_balladeer_grid(float(item["x"]), float(item["y"]))
            except (TypeError, ValueError, InvalidInputError):
                continue
        else:
            continue

        rows.append((t_val, col_i, row_i))

    if not rows:
        return pd.DataFrame(columns=["t", "col", "row"])

    df = pd.DataFrame(rows, columns=["t", "col", "row"])
    df = df.dropna().drop_duplicates()
    df = df.sort_values("t").drop_duplicates("t").reset_index(drop=True)
    df["t"] = df["t"].astype(float)
    df["col"] = df["col"].astype(int)
    df["row"] = df["row"].astype(int)
    return df


def robots_behaviour_features_from_blocks(
    blocks: Sequence[Dict[str, Any]],
    max_bots: Optional[Sequence[float]] = None,
) -> Dict[str, Any]:
    """Compute Attention Robots behavioral features using the EXACT formulas from
    feature_extraction.robots_behaviour_features().

    Never synthesizes missing blocks or silently substitutes zeros.
    """
    by_block: Dict[int, Dict[str, float]] = {}
    for entry in blocks:
        if not isinstance(entry, dict):
            continue
        b_num = entry.get("block")
        if b_num not in (1, 2, 3, 4):
            continue
        speed = _clean_json_number(entry.get("speed"))
        omissions = _clean_json_number(entry.get("omissions"))
        commissions = _clean_json_number(entry.get("commissions"))
        if speed is None or omissions is None or commissions is None:
            continue
        by_block[int(b_num)] = {
            "speed": speed,
            "omissions": omissions,
            "commissions": commissions,
        }

    r: Dict[str, Any] = {}
    for b in (1, 2, 3, 4):
        if b in by_block:
            r[f"beh_rb_speed_b{b}"] = by_block[b]["speed"]
            r[f"beh_rb_omissions_b{b}"] = by_block[b]["omissions"]
            r[f"beh_rb_commissions_b{b}"] = by_block[b]["commissions"]

    # Only compute 4-block aggregates & linear slopes when all 4 canonical blocks exist
    if len(by_block) == 4:
        speed = [by_block[b]["speed"] for b in (1, 2, 3, 4)]
        om = [by_block[b]["omissions"] for b in (1, 2, 3, 4)]
        com = [by_block[b]["commissions"] for b in (1, 2, 3, 4)]
        r["beh_rb_speed_mean"] = float(np.mean(speed))
        r["beh_rb_speed_sd"] = float(np.std(speed, ddof=1))
        r["beh_rb_speed_slope"] = float(np.polyfit(range(1, 5), speed, 1)[0])
        r["beh_rb_omissions_total"] = float(sum(om))
        r["beh_rb_commissions_total"] = float(sum(com))
        r["beh_rb_omission_slope"] = float(np.polyfit(range(1, 5), om, 1)[0])
        r["beh_rb_commission_slope"] = float(np.polyfit(range(1, 5), com, 1)[0])

    if max_bots is not None:
        valid_bots = [float(v) for v in max_bots if _clean_json_number(v) is not None]
        if len(valid_bots) >= 2:
            r["beh_rb_maxbots_mean"] = float(np.mean(valid_bots))
            r["beh_rb_maxbots_max"] = float(np.max(valid_bots))
            r["beh_rb_maxbots_sd"] = float(np.std(valid_bots, ddof=1))
        elif len(valid_bots) == 1:
            r["beh_rb_maxbots_mean"] = float(valid_bots[0])
            r["beh_rb_maxbots_max"] = float(valid_bots[0])

    return r


def slackline_features_from_events(
    events: Sequence[Dict[str, Any]],
) -> Tuple[Dict[str, Any], List[int]]:
    """Compute Attention Slackline features directly via feature_extraction.slackline_features()
    for Levels 1, 6, 11 and aggregate 'all', matching feature_extraction.extract_participant().
    """
    parsed: List[Dict[str, Any]] = []
    for ev in events:
        if not isinstance(ev, dict):
            continue
        lvl_raw = ev.get("level")
        try:
            lvl = int(lvl_raw)
        except (TypeError, ValueError):
            continue
        flags_raw = ev.get("flags", [])
        if isinstance(flags_raw, list):
            flags = [int(x) for x in flags_raw if isinstance(x, (int, float)) and math.isfinite(x)]
        else:
            flags = []
        rt_raw = _clean_json_number(ev.get("rt"))
        time_raw = _clean_json_number(ev.get("time"))
        parsed.append(
            {
                "level": lvl,
                "reacted": bool(ev.get("reacted", False)),
                "correct": bool(ev.get("correct", False)),
                "duplicated": bool(ev.get("duplicated", False)),
                "rt": rt_raw if rt_raw is not None else np.nan,
                "flags": flags,
                "focus": bool(ev.get("focus", False)),
                "time": time_raw if time_raw is not None else 0.0,
            }
        )

    if not parsed:
        return {}, []

    ev_df = pd.DataFrame(parsed)
    present_levels = sorted(int(x) for x in ev_df["level"].unique().tolist())
    out: Dict[str, Any] = {"sl_n_levels": int(ev_df["level"].nunique())}

    for lvl in (1, 6, 11):
        el = ev_df[ev_df["level"] == lvl]
        if len(el):
            out.update(fx.slackline_features(el, f"beh_sl_l{lvl}"))

    out.update(fx.slackline_features(ev_df, "beh_sl_all"))
    return _clean_dict(out), present_levels


def compute_quality_with_adaptation(
    gaze_df: pd.DataFrame,
    sampling_hz: float = fx.FS,
    acquisition_source: str = "balladeer_60hz",
    nominal_duration_s: float = fx.NOMINAL_S,
) -> Dict[str, Any]:
    """Compute exact original BALLADEER SQI via feature_extraction.quality_features().

    For non-60 Hz live webcam recordings, also computes an explicitly labeled
    sampling-frequency-adapted SQI so differences from the original 60 Hz Tobii
    protocol are transparent and never conflated.
    """
    if len(gaze_df) < 2:
        empty_original = {
            "q_n_samples": int(len(gaze_df)),
            "q_duration_s": float(gaze_df["t"].max()) if len(gaze_df) else 0.0,
            "q_valid_s": float(len(gaze_df) / fx.FS),
            "q_valid_ratio": 0.0,
            "q_n_gaps": 0,
            "q_gaps_per_min": 0.0,
            "q_gap_total_s": 0.0,
            "q_longest_gap_s": 0.0,
            "q_completion": 0.0,
            "q_SQI": 0.0,
            "q_usable_gaze": 0,
        }
        return {
            "mode": "balladeer_original_60hz" if acquisition_source in ("balladeer_60hz", "synthetic_balladeer_60hz") else "live_webcam_unvalidated",
            "original_research_sqi": empty_original,
            "webcam_adapted_sqi": None,
            "effective_sampling_hz": 0.0,
            "declared_sampling_hz": float(sampling_hz),
            "interruption_threshold_s": fx.GAP_S,
            "is_balladeer_hardware_equivalent": acquisition_source in ("balladeer_60hz", "synthetic_balladeer_60hz"),
            "adaptation_note": "Insufficient valid gaze samples (< 2) to compute signal quality.",
        }

    # 1. Exact original research SQI (GAP_S=0.10, FS=60.0, NOMINAL_S=279.0, MIN_VALID_S=30.0)
    original_sqi = _clean_dict(fx.quality_features(gaze_df))

    dt = gaze_df["t"].diff().dropna()
    pos_dt = dt[dt > 0]
    short_dt = pos_dt[pos_dt <= 0.5]
    median_dt = float(short_dt.median()) if len(short_dt) else (float(pos_dt.median()) if len(pos_dt) else 1.0 / max(sampling_hz, 1.0))
    effective_hz = float(np.clip(1.0 / max(median_dt, 1e-4), 1.0, 240.0))

    is_balladeer_60hz = acquisition_source in ("balladeer_60hz", "synthetic_balladeer_60hz")
    if is_balladeer_60hz:
        return {
            "mode": "balladeer_original_60hz",
            "original_research_sqi": original_sqi,
            "webcam_adapted_sqi": None,
            "effective_sampling_hz": round(effective_hz, 2),
            "declared_sampling_hz": float(fx.FS),
            "interruption_threshold_s": fx.GAP_S,
            "is_balladeer_hardware_equivalent": True,
            "adaptation_note": (
                "Exact BALLADEER research configuration: 60 Hz sampling, 0.10 s gap threshold, "
                "279.0 s nominal duration, 30.0 s minimum valid gaze."
            ),
        }

    # 2. Explicitly documented sampling-frequency adaptation for live webcam / browser capture
    adapted_fs = float(np.clip(effective_hz, 5.0, 120.0))
    adapted_gap_s = round(max(fx.GAP_S, 2.5 / adapted_fs), 4)
    adapted_nominal_s = max(float(nominal_duration_s), 1.0)
    adapted_gaps = dt[dt > adapted_gap_s]
    adapted_valid_s = float(len(gaze_df) / adapted_fs)
    adapted_valid_ratio = min(adapted_valid_s / adapted_nominal_s, 1.0)
    adapted_completion = min(float(gaze_df["t"].max()) / adapted_nominal_s, 1.0)
    adapted_longest_gap = float(adapted_gaps.max()) if len(adapted_gaps) else 0.0
    adapted_s_stab = 1.0 - min(adapted_longest_gap / 60.0, 1.0)
    adapted_sqi_score = (1.0 / 3.0) * adapted_valid_ratio + (1.0 / 3.0) * adapted_completion + (1.0 / 3.0) * adapted_s_stab

    webcam_adapted = {
        "q_n_samples": int(len(gaze_df)),
        "q_duration_s": float(gaze_df["t"].max()),
        "q_valid_s": round(adapted_valid_s, 3),
        "q_valid_ratio": round(adapted_valid_ratio, 4),
        "q_n_gaps": int(len(adapted_gaps)),
        "q_gaps_per_min": round(float(len(adapted_gaps) / (max(float(gaze_df["t"].max()), 1e-9) / 60.0)), 3),
        "q_gap_total_s": round(float(adapted_gaps.sum()), 3),
        "q_longest_gap_s": round(adapted_longest_gap, 3),
        "q_completion": round(adapted_completion, 4),
        "q_SQI": round(adapted_sqi_score, 4),
        "q_usable_gaze": int(adapted_valid_s >= fx.MIN_VALID_S),
        "adapted_fs_hz": round(adapted_fs, 2),
        "adapted_gap_threshold_s": adapted_gap_s,
        "adapted_nominal_s": adapted_nominal_s,
    }

    return {
        "mode": "live_webcam_unvalidated",
        "original_research_sqi": original_sqi,
        "webcam_adapted_sqi": webcam_adapted,
        "effective_sampling_hz": round(effective_hz, 2),
        "declared_sampling_hz": float(sampling_hz),
        "interruption_threshold_s": adapted_gap_s,
        "original_interruption_threshold_s": fx.GAP_S,
        "is_balladeer_hardware_equivalent": False,
        "adaptation_note": (
            f"Live browser webcam capture (~{effective_hz:.1f} Hz) differs from the original 60 Hz Tobii "
            f"BALLADEER eye tracker. Adapted gap threshold ({adapted_gap_s:.3f} s = max(0.10 s, 2.5/fs)) "
            f"and duration ({adapted_nominal_s:.0f} s) are reported separately from the unmodified 60 Hz "
            f"research SQI. Webcam acquisition has not been clinically validated as equivalent to original hardware."
        ),
    }


def evaluate_assessment_compatibility(
    extracted_features: Dict[str, Any],
    quality_report: Dict[str, Any],
    target_model: str,
    registry: ModelRegistry,
    age: float,
    acquisition_source: str,
    task_protocol: str,
    robots_blocks_present: List[int],
    slackline_levels_present: List[int],
    abbreviated_demo: bool = False,
) -> Dict[str, Any]:
    """Validate whether extracted assessment features are scientifically compatible with the
    requested fitted pipeline. Blocks unsupported predictions instead of guessing or zero-filling.
    """
    info = registry.get_model_detail(target_model)
    required_features: List[str] = list(info["features"])
    feature_set = info["feature_set"]

    present_features = [
        f for f in required_features
        if f in extracted_features and _clean_json_number(extracted_features.get(f)) is not None
    ]
    missing_features = [f for f in required_features if f not in present_features]
    coverage_ratio = len(present_features) / max(len(required_features), 1)

    warnings: List[str] = []
    blocking_reasons: List[str] = []

    if not math.isfinite(age) or age < 6.0 or age > 18.0:
        blocking_reasons.append(
            f"Age {age} is outside the BALLADEER pediatric training & AgeAdjust range (6–18 years)."
        )

    orig_sqi = quality_report["original_research_sqi"]
    adapted_sqi = quality_report.get("webcam_adapted_sqi")
    is_balladeer = acquisition_source in ("balladeer_60hz", "synthetic_balladeer_60hz", "authorized_reference")

    effective_valid_s = (
        orig_sqi["q_valid_s"]
        if is_balladeer or adapted_sqi is None
        else adapted_sqi["q_valid_s"]
    )

    needs_gaze = feature_set in ("gaze", "gaze+int", "combined", "combined+int")
    needs_behaviour = feature_set in ("behaviour", "combined", "combined+int")

    if needs_gaze and acquisition_source != "authorized_reference":
        if effective_valid_s < fx.MIN_VALID_S:
            blocking_reasons.append(
                f"Usable valid gaze duration is {effective_valid_s:.1f} s, below the original "
                f"BALLADEER minimum threshold of {fx.MIN_VALID_S:.0f} s (q_usable_gaze = 0)."
            )
        eff_hz = float(quality_report.get("effective_sampling_hz", 0.0))
        if not is_balladeer:
            blocking_reasons.append(
                f"Unvalidated live browser webcam acquisition (~{eff_hz:.1f} Hz) is blocked from producing "
                f"screening predictions on 60 Hz BALLADEER gaze models. Original feature_extraction.py dwell "
                f"durations depend on 60 Hz sample counts (n / 60.0), and browser webcam gaze has not been "
                f"empirically validated against 60 Hz eye-tracking hardware. Experimental calibration, signal "
                f"quality reporting, and feature inspection remain available; use compatible 60 Hz synthetic "
                f"recordings or authorized cohort-median reference profiles for model demonstration."
            )
        elif eff_hz < 45.0:
            blocking_reasons.append(
                f"Measured gaze sampling frequency ({eff_hz:.1f} Hz) deviates substantially from the original "
                f"60 Hz BALLADEER specification (minimum 45 Hz required for valid 60 Hz dwell-count features)."
            )

    if needs_behaviour and acquisition_source != "authorized_reference":
        if task_protocol == "video-testbed":
            blocking_reasons.append(
                f"Model '{target_model}' requires BALLADEER behavioral features (Robots 4 blocks + Slackline), "
                f"which are not collected during passive video-testbed sessions."
            )
        if len(robots_blocks_present) < 4:
            blocking_reasons.append(
                f"Incomplete Attention Robots protocol: recorded blocks {robots_blocks_present or 'none'} "
                f"(all 4 blocks [1, 2, 3, 4] are required to compute beh_rb_* speeds, totals, and slopes without fabrication)."
            )
        if not slackline_levels_present:
            blocking_reasons.append(
                "Missing Attention Slackline behavioral events (Levels 1, 6, and 11 required for full BALLADEER alignment)."
            )
        elif set(slackline_levels_present) != {1, 6, 11}:
            missing_lvls = sorted({1, 6, 11} - set(slackline_levels_present))
            warnings.append(
                f"Partial Attention Slackline levels recorded ({slackline_levels_present}); missing levels {missing_lvls} "
                f"will remain NaN and be handled by the fitted training median SimpleImputer rather than zero-filled."
            )

    if abbreviated_demo:
        blocking_reasons.append(
            "Abbreviated quick-demo task duration/grid does not satisfy the 279 s BALLADEER Robots + 3-level Slackline protocol. "
            "Switch to Full BALLADEER Protocol or Research Demonstration Mode for compatible model inference."
        )

    if acquisition_source == "cursor_demo":
        blocking_reasons.append(
            "Cursor-simulated gaze is a UI demonstration input only and is scientifically incompatible with eye-tracking ADHD models."
        )

    if coverage_ratio < 0.65:
        blocking_reasons.append(
            f"Only {len(present_features)}/{len(required_features)} ({coverage_ratio * 100:.0f}%) required features for "
            f"'{target_model}' were validly extracted (minimum 65% non-missing required to prevent imputation-dominated outputs)."
        )
    elif missing_features:
        warnings.append(
            f"{len(missing_features)} of {len(required_features)} features were unavailable and left as NaN for the "
            f"fitted pipeline's SimpleImputer (never substituted with zeros)."
        )

    compatible = len(blocking_reasons) == 0
    if not compatible:
        if acquisition_source == "live_webcam" and not abbreviated_demo:
            tier = "live_webcam_unvalidated"
            evidence_category = "unvalidated_live_webcam"
        else:
            tier = "incompatible"
            evidence_category = "incompatible_blocked"
    elif acquisition_source == "authorized_reference":
        tier = "authorized_reference_demo"
        evidence_category = "deployed_model_prediction"
    elif is_balladeer:
        tier = "balladeer_compatible"
        evidence_category = "deployed_model_prediction"
    else:
        tier = "live_webcam_unvalidated"
        evidence_category = "unvalidated_live_webcam"

    return {
        "compatible": compatible,
        "compatibility_tier": tier,
        "evidence_category": evidence_category,
        "target_model": target_model,
        "feature_set": feature_set,
        "present_feature_count": len(present_features),
        "required_feature_count": len(required_features),
        "feature_coverage_ratio": round(coverage_ratio, 4),
        "missing_features": missing_features,
        "robots_blocks_present": robots_blocks_present,
        "slackline_levels_present": slackline_levels_present,
        "warnings": warnings,
        "blocking_reasons": blocking_reasons,
    }


def extract_assessment_pipeline(
    registry: ModelRegistry,
    age: float,
    gaze_samples: Sequence[Dict[str, Any]],
    robots_blocks: Sequence[Dict[str, Any]] = (),
    robots_max_bots: Optional[Sequence[float]] = None,
    slackline_events: Sequence[Dict[str, Any]] = (),
    timestamp_unit: str = "seconds",
    sampling_hz: float = fx.FS,
    acquisition_source: str = "live_webcam",
    task_protocol: str = "balladeer-battery",
    nominal_duration_s: float = fx.NOMINAL_S,
    abbreviated_demo: bool = False,
    target_model: str = "rf_combined",
    companion_model: Optional[str] = "xgb_behaviour",
    run_inference: bool = True,
    top_k: int = 10,
) -> Dict[str, Any]:
    """End-to-end authoritative Stage 4 extraction -> SQI -> compatibility check -> validated inference."""
    gaze_df = normalize_gaze_samples_to_df(gaze_samples, timestamp_unit=timestamp_unit)

    quality_report = compute_quality_with_adaptation(
        gaze_df=gaze_df,
        sampling_hz=sampling_hz,
        acquisition_source=acquisition_source,
        nominal_duration_s=nominal_duration_s,
    )

    extracted: Dict[str, Any] = {}
    if len(gaze_df) >= 2:
        extracted.update(_clean_dict(fx.gaze_features(gaze_df)))
        extracted.update(_clean_dict(fx.interruption_features(gaze_df)))

    robots_blocks_present = sorted(
        {
            int(b["block"])
            for b in robots_blocks
            if isinstance(b, dict) and b.get("block") in (1, 2, 3, 4)
        }
    )
    if robots_blocks or robots_max_bots:
        extracted.update(robots_behaviour_features_from_blocks(robots_blocks, robots_max_bots))

    sl_features, slackline_levels_present = slackline_features_from_events(slackline_events)
    if sl_features:
        extracted.update(sl_features)

    compatibility = evaluate_assessment_compatibility(
        extracted_features=extracted,
        quality_report=quality_report,
        target_model=target_model,
        registry=registry,
        age=age,
        acquisition_source=acquisition_source,
        task_protocol=task_protocol,
        robots_blocks_present=robots_blocks_present,
        slackline_levels_present=slackline_levels_present,
        abbreviated_demo=abbreviated_demo,
    )

    inference_result: Optional[Dict[str, Any]] = None
    companion_result: Optional[Dict[str, Any]] = None
    companion_compatibility: Optional[Dict[str, Any]] = None

    if run_inference and compatibility["compatible"]:
        record = {**extracted, "age": float(age)}
        inference_result = registry.predict_and_explain(
            model_name=target_model,
            records=[record],
            top_k=top_k,
            include_transformed=True,
        )

        if companion_model and companion_model != target_model:
            companion_compatibility = evaluate_assessment_compatibility(
                extracted_features=extracted,
                quality_report=quality_report,
                target_model=companion_model,
                registry=registry,
                age=age,
                acquisition_source=acquisition_source,
                task_protocol=task_protocol,
                robots_blocks_present=robots_blocks_present,
                slackline_levels_present=slackline_levels_present,
                abbreviated_demo=abbreviated_demo,
            )
            if companion_compatibility["compatible"]:
                companion_result = registry.predict_and_explain(
                    model_name=companion_model,
                    records=[record],
                    top_k=min(top_k, 8),
                    include_transformed=False,
                )

    return {
        "extractor_source": "ml-service/feature_extraction.py",
        "protocol_constants": {
            "GAP_S": fx.GAP_S,
            "NOMINAL_S": fx.NOMINAL_S,
            "FS": fx.FS,
            "MIN_VALID_S": fx.MIN_VALID_S,
            "SHORT_GAP_S": fx.SHORT_GAP_S,
            "LONG_GAP_S": fx.LONG_GAP_S,
        },
        "quality": quality_report,
        "extracted_features": extracted,
        "compatibility": compatibility,
        "companion_compatibility": companion_compatibility,
        "inference": inference_result,
        "companion_inference": companion_result,
    }


def degrade_gaze_samples(
    df: pd.DataFrame,
    kind: str = "random",
    level: float = 0.3,
    seg_s: float = 2.0,
    seed: int = 0,
) -> pd.DataFrame:
    """EXACT raw-sample degradation function from all_models_ADHD.ipynb (Cell 18).

    - kind == 'random': independent per-sample Bernoulli removal with p = level
    - kind == 'segment': partitions timeline into seg_s (2.0 s) bins and drops round(level * n_segments) bins
    """
    if kind not in ("random", "segment"):
        raise InvalidInputError("Degradation kind must be 'random' or 'segment'.")
    if not math.isfinite(level) or level < 0.0 or level > 0.95:
        raise InvalidInputError("Degradation level must be between 0.0 and 0.95.")
    if not math.isfinite(seg_s) or seg_s <= 0.0:
        raise InvalidInputError("Segment duration seg_s must be positive.")

    rng = np.random.default_rng(int(seed))
    e = df.sort_values("t").reset_index(drop=True)
    if level <= 0.0 or len(e) == 0:
        return e.copy()

    if kind == "random":
        keep = rng.random(len(e)) >= level
    else:
        seg = (e["t"] // seg_s).astype(int)
        ids = seg.unique()
        n_drop = int(round(level * len(ids)))
        n_drop = min(max(n_drop, 0), max(len(ids) - 1, 0))
        if n_drop == 0:
            return e.copy()
        drop = rng.choice(ids, size=n_drop, replace=False)
        keep = ~seg.isin(drop).values

    return e[keep].reset_index(drop=True)


def _generate_synthetic_balladeer_recording(
    recording_id: str,
    title: str,
    description: str,
    age: int,
    seed: int,
    dwell_mean_s: float,
    dwell_sd_scale: float,
    q4_decay_factor: float,
    natural_gap_prob: float,
    jump_prob: float,
    sl_focus_ratios: Dict[str, float],
) -> Tuple[Dict[str, Any], pd.DataFrame]:
    """Generate a deterministic, privacy-safe synthetic 60 Hz BALLADEER-format raw gaze
    trajectory over the 14x47 Attention Robots grid (t in [0, 279.0] s).

    Contains zero real participant data.
    """
    rng = np.random.default_rng(seed)
    dt = 1.0 / fx.FS
    t = 0.0
    row = 0
    col = 0
    direction = 1

    ts: List[float] = []
    cols: List[int] = []
    rows: List[int] = []

    while t < fx.NOMINAL_S:
        quarter_progress = t / fx.NOMINAL_S
        # Dwell duration scales with quarter fatigue/decay
        local_mean = max(0.08, dwell_mean_s * (1.0 + q4_decay_factor * quarter_progress))
        dur = float(np.clip(rng.gamma(shape=max(1.2, 1.0 / (dwell_sd_scale ** 2)), scale=local_mean * (dwell_sd_scale ** 2)), 0.05, 2.4))
        n_steps = max(2, int(round(dur * fx.FS)))

        for _ in range(n_steps):
            if t >= fx.NOMINAL_S:
                break
            ts.append(round(t, 6))
            cols.append(int(col))
            rows.append(int(row))
            t += dt

        # Natural blink / look-away gap (> 0.10 s)
        if rng.random() < natural_gap_prob:
            gap_dur = float(rng.choice([0.18, 0.32, 0.65, 1.4, 2.8], p=[0.42, 0.28, 0.16, 0.10, 0.04]))
            t += gap_dur

        # Next grid robot cell
        if rng.random() < jump_prob:
            col = int(rng.integers(0, 47))
            row = int(rng.integers(0, 14))
        else:
            step = int(rng.choice([1, 1, 1, 2, -1], p=[0.55, 0.15, 0.10, 0.12, 0.08]))
            next_col = col + direction * step
            if next_col >= 47:
                row = (row + 1) % 14
                col = 0
            elif next_col < 0:
                col = 0
                direction = 1
            else:
                col = next_col

    df = pd.DataFrame({"t": ts, "col": cols, "row": rows})
    q = _clean_dict(fx.quality_features(df))
    meta = {
        "id": recording_id,
        "title": title,
        "description": description,
        "source_type": "synthetic_balladeer_60hz",
        "is_real_participant": False,
        "age": age,
        "sampling_hz": fx.FS,
        "nominal_duration_s": fx.NOMINAL_S,
        "n_samples": int(len(df)),
        "baseline_sqi": round(float(q["q_SQI"]), 4),
        "baseline_gaps": int(q["q_n_gaps"]),
        "sl_focus_ratios": sl_focus_ratios,
    }
    return meta, df


def get_synthetic_recordings_catalog() -> Dict[str, Tuple[Dict[str, Any], pd.DataFrame]]:
    if not _SYNTHETIC_RECORDINGS_CACHE:
        specs = [
            dict(
                recording_id="synth_balladeer_steady_12y",
                title="Synthetic 60 Hz BALLADEER · Steady Grid Scan (Age 12)",
                description="Deterministic synthetic 279 s 60 Hz trajectory across the 14×47 Robots grid with low dwell variability and few natural look-away gaps.",
                age=12,
                seed=4011,
                dwell_mean_s=0.38,
                dwell_sd_scale=0.55,
                q4_decay_factor=-0.05,
                natural_gap_prob=0.05,
                jump_prob=0.08,
                sl_focus_ratios={
                    "et_sl_l1_focus_ratio": 0.84,
                    "et_sl_l6_focus_ratio": 0.79,
                    "et_sl_l11_focus_ratio": 0.82,
                    "et_sl_all_focus_ratio": 0.81,
                },
            ),
            dict(
                recording_id="synth_balladeer_variable_10y",
                title="Synthetic 60 Hz BALLADEER · Variable Dwells & Q4 Decay (Age 10)",
                description="Deterministic synthetic 279 s 60 Hz trajectory with higher dwell variability, more spatial jumps, and slower Q4 scanning.",
                age=10,
                seed=4012,
                dwell_mean_s=0.31,
                dwell_sd_scale=0.95,
                q4_decay_factor=0.35,
                natural_gap_prob=0.14,
                jump_prob=0.22,
                sl_focus_ratios={
                    "et_sl_l1_focus_ratio": 0.66,
                    "et_sl_l6_focus_ratio": 0.58,
                    "et_sl_l11_focus_ratio": 0.54,
                    "et_sl_all_focus_ratio": 0.59,
                },
            ),
            dict(
                recording_id="synth_balladeer_gappy_9y",
                title="Synthetic 60 Hz BALLADEER · Natural Interruption Bursts (Age 9)",
                description="Deterministic synthetic 279 s 60 Hz trajectory containing realistic baseline tracking gaps to examine RQ1 interruption interaction under added loss.",
                age=9,
                seed=4013,
                dwell_mean_s=0.34,
                dwell_sd_scale=0.82,
                q4_decay_factor=0.20,
                natural_gap_prob=0.22,
                jump_prob=0.16,
                sl_focus_ratios={
                    "et_sl_l1_focus_ratio": 0.72,
                    "et_sl_l6_focus_ratio": 0.64,
                    "et_sl_l11_focus_ratio": 0.61,
                    "et_sl_all_focus_ratio": 0.65,
                },
            ),
        ]
        for s in specs:
            meta, df = _generate_synthetic_balladeer_recording(**s)
            _SYNTHETIC_RECORDINGS_CACHE[s["recording_id"]] = (meta, df)
    return _SYNTHETIC_RECORDINGS_CACHE


def get_authorized_reference_demos(reference_dir: Path) -> List[Dict[str, Any]]:
    """Return the authorized synthetic reference median inputs (Ages 8, 12, 16) from
    reference_data/rf_combined_reference_inputs.csv. These are training-set medians
    created during Colab export — zero individual participant records.
    """
    ref_path = reference_dir / "rf_combined_reference_inputs.csv"
    if not ref_path.exists():
        return []
    df = pd.read_csv(ref_path)
    demos: List[Dict[str, Any]] = []
    for idx, row in df.iterrows():
        age_val = int(round(float(row["age"])))
        feat_dict = {
            k: float(row[k])
            for k in df.columns
            if k not in ("age", "age2") and math.isfinite(float(row[k]))
        }
        demos.append(
            {
                "id": f"ref_median_age_{age_val}",
                "title": f"Authorized Reference Profile · BALLADEER Training Median (Age {age_val})",
                "description": (
                    f"Synthetic cohort-median 70-feature vector at Age {age_val} exported with the Colab "
                    f"deployment package for prediction parity & research demonstration (contains no individual subject data)."
                ),
                "source_type": "authorized_reference",
                "is_real_participant": False,
                "age": age_val,
                "n_features": len(feat_dict),
                "features": feat_dict,
            }
        )
    return demos


def _build_timeline_visualization(
    orig_df: pd.DataFrame,
    deg_df: pd.DataFrame,
    n_bins: int = 93,
    max_scatter_points: int = 420,
) -> Dict[str, Any]:
    """Build compact visualization arrays for Original vs Degraded gaze plots & coverage timeline."""
    t_max = max(float(orig_df["t"].max()) if len(orig_df) else fx.NOMINAL_S, 1.0)
    bin_edges = np.linspace(0.0, t_max, n_bins + 1)
    orig_counts, _ = np.histogram(orig_df["t"].values, bins=bin_edges)
    deg_counts, _ = np.histogram(deg_df["t"].values if len(deg_df) else np.array([]), bins=bin_edges)

    timeline_bins = []
    for i in range(n_bins):
        o_c = int(orig_counts[i])
        d_c = int(deg_counts[i])
        timeline_bins.append(
            {
                "t_start": round(float(bin_edges[i]), 2),
                "t_end": round(float(bin_edges[i + 1]), 2),
                "original_samples": o_c,
                "degraded_samples": d_c,
                "retained_ratio": round(d_c / o_c, 3) if o_c > 0 else 0.0,
            }
        )

    def _downsample(frame: pd.DataFrame) -> List[Dict[str, Any]]:
        if len(frame) == 0:
            return []
        stride = max(1, len(frame) // max_scatter_points)
        sub = frame.iloc[::stride]
        return [
            {
                "t": round(float(r.t), 3),
                "col": int(r.col),
                "row": int(r.row),
            }
            for r in sub.itertuples(index=False)
        ]

    # Identify longest gaps (> 0.5s) in degraded recording for visual callout
    deg_gaps: List[Dict[str, float]] = []
    if len(deg_df) >= 2:
        dt = deg_df["t"].diff()
        mask = dt > fx.GAP_S
        starts = (deg_df["t"] - dt)[mask].values
        ends = deg_df["t"][mask].values
        durs = dt[mask].values
        order = np.argsort(-durs)[:25]
        for idx in order:
            deg_gaps.append(
                {
                    "start": round(float(starts[idx]), 2),
                    "end": round(float(ends[idx]), 2),
                    "duration": round(float(durs[idx]), 3),
                }
            )
        deg_gaps.sort(key=lambda g: g["start"])

    return {
        "duration_s": round(t_max, 2),
        "original_sample_count": int(len(orig_df)),
        "degraded_sample_count": int(len(deg_df)),
        "samples_removed": int(len(orig_df) - len(deg_df)),
        "actual_removed_pct": round(
            ((len(orig_df) - len(deg_df)) / max(len(orig_df), 1)) * 100.0, 2
        ),
        "timeline_bins": timeline_bins,
        "original_points": _downsample(orig_df),
        "degraded_points": _downsample(deg_df),
        "top_degraded_gaps": deg_gaps,
    }


def run_raw_sample_degradation_experiment(
    registry: ModelRegistry,
    age: float,
    loss_kind: str = "random",
    loss_pct: float = 40.0,
    seed: int = 0,
    seg_s: float = 2.0,
    recording_id: Optional[str] = "synth_balladeer_variable_10y",
    raw_samples: Optional[Sequence[Dict[str, Any]]] = None,
    timestamp_unit: str = "seconds",
    models: Sequence[str] = DEGRADATION_MODEL_KEYS,
    top_k: int = 10,
) -> Dict[str, Any]:
    """Execute genuine raw-sample degradation -> recompute features & SQI via feature_extraction.py
    -> run real inference + TreeExplainer SHAP across RF/XGB Gaze and Gaze+Interruption models.
    """
    if loss_kind not in ("random", "segment"):
        raise InvalidInputError("loss_kind must be 'random' or 'segment'.")
    if not math.isfinite(loss_pct) or loss_pct < 0.0 or loss_pct > 90.0:
        raise InvalidInputError("loss_pct must be between 0 and 90.")
    if not math.isfinite(age) or age < 6.0 or age > 18.0:
        raise InvalidInputError("age must be between 6 and 18.")

    selected_models = list(models) if models else list(DEGRADATION_MODEL_KEYS)
    for m in selected_models:
        if m not in DEGRADATION_MODEL_KEYS:
            raise InvalidInputError(
                f"Degradation model '{m}' is not in the supported gaze comparison set {list(DEGRADATION_MODEL_KEYS)}."
            )

    sl_focus_overrides: Dict[str, float] = {}
    recording_meta: Dict[str, Any]

    if raw_samples is not None and len(raw_samples) > 0:
        orig_df = normalize_gaze_samples_to_df(raw_samples, timestamp_unit=timestamp_unit)
        if len(orig_df) < 20:
            raise InvalidInputError(
                f"At least 20 valid gaze samples are required for raw-sample degradation (received {len(orig_df)})."
            )
        recording_meta = {
            "id": "custom_uploaded_samples",
            "title": "Uploaded / Recorded Raw Gaze Sequence",
            "source_type": "custom_raw_samples",
            "is_real_participant": False,
            "age": age,
            "n_samples": int(len(orig_df)),
        }
    else:
        catalog = get_synthetic_recordings_catalog()
        chosen_id = recording_id or "synth_balladeer_variable_10y"
        if chosen_id not in catalog:
            raise InvalidInputError(
                f"Unknown synthetic recording_id '{chosen_id}'. Available: {list(catalog.keys())}"
            )
        recording_meta, orig_df = catalog[chosen_id]
        sl_focus_overrides = dict(recording_meta.get("sl_focus_ratios", {}))

    level = float(loss_pct) / 100.0
    deg_df = degrade_gaze_samples(orig_df, kind=loss_kind, level=level, seg_s=seg_s, seed=seed)

    # Recompute exact SQI, gaze features, and interruption features on BOTH original and degraded samples
    orig_sqi = _clean_dict(fx.quality_features(orig_df))
    orig_gaze = _clean_dict(fx.gaze_features(orig_df))
    orig_int = _clean_dict(fx.interruption_features(orig_df))

    if len(deg_df) >= 2:
        deg_sqi = _clean_dict(fx.quality_features(deg_df))
        deg_gaze = _clean_dict(fx.gaze_features(deg_df))
        deg_int = _clean_dict(fx.interruption_features(deg_df))
    else:
        deg_sqi = {
            "q_n_samples": int(len(deg_df)),
            "q_duration_s": 0.0,
            "q_valid_s": 0.0,
            "q_valid_ratio": 0.0,
            "q_n_gaps": 0,
            "q_gaps_per_min": 0.0,
            "q_gap_total_s": 0.0,
            "q_longest_gap_s": 0.0,
            "q_completion": 0.0,
            "q_SQI": 0.0,
            "q_usable_gaze": 0,
        }
        deg_gaze = {}
        deg_int = {}

    orig_record = {**orig_gaze, **orig_int, **sl_focus_overrides, "age": float(age)}
    deg_record = {**deg_gaze, **deg_int, **sl_focus_overrides, "age": float(age)}

    # Key feature deltas (original -> degraded)
    tracked_keys = [
        "et_n_dwells",
        "et_dwells_per_min",
        "et_dwell_mean_s",
        "et_dwell_sd_s",
        "et_dwell_cv",
        "et_short_dwell_ratio",
        "et_row_sd",
        "et_spatial_entropy",
        "et_n_transitions",
        "et_trans_dist_mean",
        "et_dwell_rate_change",
        "int_n_gaps",
        "int_gaps_per_min",
        "int_gap_mean_s",
        "int_gap_max_s",
        "int_short_gap_ratio",
        "int_long_gap_ratio",
        "int_gap_time_share",
    ]
    feature_deltas: List[Dict[str, Any]] = []
    for k in tracked_keys:
        o_v = _clean_json_number(orig_record.get(k))
        d_v = _clean_json_number(deg_record.get(k))
        delta = (d_v - o_v) if (o_v is not None and d_v is not None) else None
        pct_change = (
            ((d_v - o_v) / abs(o_v) * 100.0)
            if (o_v is not None and d_v is not None and abs(o_v) > 1e-9)
            else None
        )
        feature_deltas.append(
            {
                "feature": k,
                "group": "interruption" if k.startswith("int_") else "gaze",
                "baseline": round(o_v, 4) if o_v is not None else None,
                "degraded": round(d_v, 4) if d_v is not None else None,
                "delta": round(delta, 4) if delta is not None else None,
                "pct_change": round(pct_change, 1) if pct_change is not None else None,
            }
        )

    # Run real model inference + genuine TreeExplainer SHAP for each requested model
    model_comparisons: Dict[str, Any] = {}
    for model_key in selected_models:
        resp = registry.predict_and_explain(
            model_name=model_key,
            records=[orig_record, deg_record],
            top_k=top_k,
            include_transformed=False,
        )
        base_pred = resp["results"][0]
        deg_pred = resp["results"][1]
        base_exp = resp["explanations"][0] if resp.get("explanations") else None
        deg_exp = resp["explanations"][1] if resp.get("explanations") else None

        # Compute exact per-feature SHAP shifts
        shap_shifts: List[Dict[str, Any]] = []
        if base_exp and deg_exp:
            base_map = {item["feature"]: item for item in base_exp["all_contributions"]}
            deg_map = {item["feature"]: item for item in deg_exp["all_contributions"]}
            for feat_name, b_item in base_map.items():
                d_item = deg_map.get(feat_name)
                if not d_item:
                    continue
                delta_shap = float(d_item["shap_value"] - b_item["shap_value"])
                shap_shifts.append(
                    {
                        "feature": feat_name,
                        "group": "interruption" if feat_name.startswith("int_") else "gaze",
                        "baseline_shap": round(float(b_item["shap_value"]), 5),
                        "degraded_shap": round(float(d_item["shap_value"]), 5),
                        "delta_shap": round(delta_shap, 5),
                        "abs_delta_shap": round(abs(delta_shap), 5),
                        "baseline_value": b_item["raw_value"],
                        "degraded_value": d_item["raw_value"],
                    }
                )
            shap_shifts.sort(key=lambda s: s["abs_delta_shap"], reverse=True)

        # Share of absolute SHAP attributed to interruption features (RQ1/RQ2b)
        def _int_shap_share(exp_item: Optional[Dict[str, Any]]) -> Optional[float]:
            if not exp_item:
                return None
            total = sum(abs(float(c["shap_value"])) for c in exp_item["all_contributions"])
            if total <= 1e-12:
                return 0.0
            intr = sum(
                abs(float(c["shap_value"]))
                for c in exp_item["all_contributions"]
                if c["feature"].startswith("int_")
            )
            return round(intr / total, 4)

        score_delta = float(deg_pred["score"] - base_pred["score"])
        model_comparisons[model_key] = {
            "model_name": model_key,
            "model_family": resp["model_family"],
            "feature_set": resp["feature_set"],
            "n_features": resp["n_features"],
            "threshold": resp["threshold"],
            "output_scale": resp.get("output_scale"),
            "baseline": {
                "score": base_pred["score"],
                "probability_adhd": base_pred.get("probability_adhd", base_pred["score"]),
                "predicted_label": base_pred["predicted_label"],
                "prediction": base_pred["prediction"],
                "missing_features_imputed_count": base_pred["missing_features_imputed_count"],
                "shap_base_value": base_exp["base_value"] if base_exp else None,
                "shap_additivity_error": base_exp["additivity_error"] if base_exp else None,
                "interruption_shap_share": _int_shap_share(base_exp),
                "top_contributions": base_exp["top_contributions"][:top_k] if base_exp else [],
            },
            "degraded": {
                "score": deg_pred["score"],
                "probability_adhd": deg_pred.get("probability_adhd", deg_pred["score"]),
                "predicted_label": deg_pred["predicted_label"],
                "prediction": deg_pred["prediction"],
                "missing_features_imputed_count": deg_pred["missing_features_imputed_count"],
                "shap_base_value": deg_exp["base_value"] if deg_exp else None,
                "shap_additivity_error": deg_exp["additivity_error"] if deg_exp else None,
                "interruption_shap_share": _int_shap_share(deg_exp),
                "top_contributions": deg_exp["top_contributions"][:top_k] if deg_exp else [],
            },
            "score_delta": round(score_delta, 5),
            "prediction_flipped": bool(base_pred["prediction"] != deg_pred["prediction"]),
            "top_shap_shifts": shap_shifts[:top_k],
        }

    viz = _build_timeline_visualization(orig_df, deg_df)

    return {
        "evidence_category": "newly_executed_degradation_experiment",
        "experiment_note": (
            "Executed genuine raw gaze-sample removal via original notebook degrade() function, "
            "recomputed SQI + gaze + interruption features via feature_extraction.py, and ran fitted "
            "Colab pipelines with TreeExplainer SHAP. Single-recording predictions only — no ROC-AUC "
            "or population-level metrics are computed or fabricated from an individual recording."
        ),
        "config": {
            "recording": recording_meta,
            "age": float(age),
            "loss_kind": loss_kind,
            "loss_pct": float(loss_pct),
            "seg_s": float(seg_s),
            "seed": int(seed),
            "models": selected_models,
        },
        "quality": {
            "baseline": orig_sqi,
            "degraded": deg_sqi,
            "sqi_delta": round(float(deg_sqi["q_SQI"]) - float(orig_sqi["q_SQI"]), 4),
        },
        "visualization": viz,
        "feature_deltas": feature_deltas,
        "models": model_comparisons,
    }
