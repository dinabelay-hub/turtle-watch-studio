import {
  ExtractedFeatures,
  MLModelKey,
  MLPrediction,
  SecondaryModelPrediction,
  ShapContribution,
  TaskProtocol,
} from '../types';
import { apiFetch } from './api';

export class MLServiceUnavailableError extends Error {
  public readonly statusCode: number;
  constructor(message: string, statusCode = 503) {
    super(message);
    this.name = 'MLServiceUnavailableError';
    this.statusCode = statusCode;
  }
}

export interface MLHealthResponse {
  available: boolean;
  status: string;
  ready_for_inference: boolean;
  expected_models?: number;
  loaded_models_count?: number;
  loaded_models?: string[];
  missing_joblib_artifacts?: string[];
  versions?: Record<string, string>;
  error?: string;
}

export interface MLModelInfo {
  name: MLModelKey;
  role: 'primary' | 'research';
  model: 'RF' | 'XGB' | 'SVM' | 'LR';
  feature_set: string;
  n_features: number;
  threshold: number;
  threshold_rule: string;
  positive_class: number;
  classes: number[];
  score_type: 'predict_proba' | 'decision_function';
  pipeline_steps: string[];
  training_samples?: number;
  training_adhd?: number;
  training_controls?: number;
  loaded: boolean;
  status: string;
  error?: string | null;
  shap_supported: boolean;
  explainer_type?: string | null;
  shap_output_scale?: 'probability' | 'log_odds' | null;
}

export interface MLModelsListResponse {
  count: number;
  primary_models: MLModelKey[];
  research_models: MLModelKey[];
  models: MLModelInfo[];
}

export interface MLServicePredictResultItem {
  score: number;
  score_type: 'predict_proba' | 'decision_function';
  threshold: number;
  threshold_rule: string;
  prediction: number;
  predicted_label: 'ADHD' | 'Control';
  positive_class: number;
  probability_adhd?: number;
  missing_features_imputed_count: number;
  missing_features_imputed: string[];
  transformed_features?: Record<string, number>;
}

export interface MLServiceShapItem {
  feature: string;
  shap_value: number;
  abs_shap_value: number;
  direction: 'ADHD' | 'Control';
  raw_value: number | null;
  transformed_value: number;
}

export interface MLServiceExplanationResultItem {
  explainer_type: string;
  output_scale: 'probability' | 'log_odds';
  base_value: number;
  shap_sum: number;
  reconstructed_output: number;
  model_output_on_shap_scale: number;
  additivity_error: number;
  probability_adhd: number;
  top_contributions: MLServiceShapItem[];
  all_contributions: MLServiceShapItem[];
}

export interface MLPredictAndExplainResponse {
  model_name: MLModelKey;
  model_family: 'RF' | 'XGB' | 'SVM' | 'LR';
  feature_set: string;
  n_features: number;
  score_type: 'predict_proba' | 'decision_function';
  threshold: number;
  results: MLServicePredictResultItem[];
  explanation_supported: boolean;
  explanation_note?: string;
  explainer_type?: string | null;
  output_scale?: 'probability' | 'log_odds' | null;
  explanations?: MLServiceExplanationResultItem[] | null;
}

export const MODEL_DISPLAY_NAMES: Record<MLModelKey, string> = {
  rf_combined: 'Random Forest (Combined, 70f)',
  xgb_behaviour: 'XGBoost (Behaviour, 33f)',
  svm_gaze: 'SVM RBF (Gaze, 37f)',
  lr_gaze: 'Logistic Regression (Gaze, 37f)',
  rf_gaze: 'Random Forest (Gaze, 37f)',
  xgb_gaze: 'XGBoost (Gaze, 37f)',
  rf_gaze_int: 'Random Forest (Gaze + Int, 49f)',
  xgb_gaze_int: 'XGBoost (Gaze + Int, 49f)',
};

function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

/**
 * Fetches live health status from the Python ML service via Express /api/ml/health.
 * Never fabricates availability.
 */
export async function fetchMLHealth(): Promise<MLHealthResponse> {
  try {
    const resp = await apiFetch('/api/ml/health');
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return {
        available: false,
        status: data.status || 'unavailable',
        ready_for_inference: false,
        error: data.error || data.detail || `ML service returned HTTP ${resp.status}`,
        ...data,
      };
    }
    return data as MLHealthResponse;
  } catch (err: any) {
    return {
      available: false,
      status: 'unavailable',
      ready_for_inference: false,
      error: err?.message || 'Failed to contact /api/ml/health',
    };
  }
}

/**
 * Fetches all 8 fitted model schemas & load statuses from /api/ml/models.
 */
export async function fetchMLModels(): Promise<MLModelsListResponse> {
  const resp = await apiFetch('/api/ml/models');
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new MLServiceUnavailableError(
      data.error || data.detail || `Failed to fetch model registry (HTTP ${resp.status})`,
      resp.status
    );
  }
  return data as MLModelsListResponse;
}

/**
 * Calls the genuine Python ML service via Express /api/ml/predict-and-explain.
 * Throws MLServiceUnavailableError on connectivity or artifact errors — never fabricates predictions.
 */
export async function predictAndExplainModel(
  modelKey: MLModelKey,
  records: Array<Record<string, number | null | undefined>>,
  options?: { topK?: number; includeTransformed?: boolean; signal?: AbortSignal }
): Promise<MLPredictAndExplainResponse> {
  let resp: Response;
  try {
    resp = await apiFetch('/api/ml/predict-and-explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model_name: modelKey,
        records,
        top_k: options?.topK ?? 12,
        include_transformed: options?.includeTransformed ?? true,
      }),
      signal: options?.signal,
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw err;
    }
    throw new MLServiceUnavailableError(
      `ML inference request failed: ${err?.message || 'network error'}`,
      503
    );
  }

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new MLServiceUnavailableError(
      data.error || data.detail || `ML service error (HTTP ${resp.status})`,
      resp.status
    );
  }
  return data as MLPredictAndExplainResponse;
}

/**
 * Maps Turtle-Watch ExtractedFeatures (plus any exact BALLADEER CSV/JSON overrides)
 * to the canonical column names expected by model_metadata.json.
 *
 * Unmeasured features remain omitted so the fitted SimpleImputer inside each joblib
 * pipeline handles missingness identically to the research pipeline.
 */
export function mapExtractedFeaturesToModelRecord(
  features: ExtractedFeatures,
  age: number,
  rawOverrides?: Record<string, number | null | undefined>
): Record<string, number | null | undefined> {
  const record: Record<string, number | null | undefined> = {
    age,
    // Gaze dwell features
    et_dwell_mean_s: features.et_dwell_mean_s,
    et_dwell_sd_s: features.et_dwell_sd_s,
    et_dwell_cv: features.et_dwell_cv,
    et_dwell_max_s: features.et_dwell_max_s,
    et_short_dwell_ratio: features.short_dwell_ratio,
    // Gaze spatial exploration features
    et_row_sd: features.et_row_sd,
    et_spatial_entropy: features.spatial_entropy,
    // Gaze transitions
    et_trans_dist_mean: features.et_trans_dist_mean,
    et_trans_dist_sd: features.et_trans_dist_sd,
    et_direction_entropy: features.direction_entropy,
    // Gaze time-course
    et_dwells_per_min_q1: features.et_dwells_per_min_q1,
    et_dwell_rate_change: features.et_dwell_rate_change,
    // Interruption features (RQ1 gaze+int models)
    int_gaps_per_min: features.interruption_frequency_per_min,
    int_gap_mean_s: features.mean_interruption_duration_s,
    int_gap_max_s: features.longest_gap_s,
  };

  // Gamified BALLADEER behavioral & Slackline ROI mappings when present
  if (features.et_sl_focus_ratio !== undefined) {
    record.et_sl_all_focus_ratio = features.et_sl_focus_ratio;
    record.et_sl_l11_focus_ratio = features.et_sl_focus_ratio;
  }
  if (features.beh_speed_sd_s !== undefined) {
    record.beh_rb_speed_sd = features.beh_speed_sd_s;
  }
  if (features.beh_commissions !== undefined) {
    record.beh_rb_commissions_total = features.beh_commissions;
  }
  if (features.beh_omissions !== undefined) {
    record.beh_rb_omissions_total = features.beh_omissions;
  }
  if (features.beh_rt_mean_ms !== undefined) {
    // Original BALLADEER Slackline RTs are in seconds
    record.beh_sl_all_rt_mean = Number((features.beh_rt_mean_ms / 1000).toFixed(4));
  }
  if (features.beh_rt_sd_ms !== undefined) {
    record.beh_sl_all_rt_sd = Number((features.beh_rt_sd_ms / 1000).toFixed(4));
  }

  // Exact BALLADEER CSV/JSON overrides always take precedence (excluding age2 so Python computes age**2 cleanly)
  if (rawOverrides) {
    for (const [key, val] of Object.entries(rawOverrides)) {
      if (key === 'age' || key === 'age2') continue;
      if (typeof val === 'number' && Number.isFinite(val)) {
        record[key] = val;
      }
    }
  }

  return record;
}

function mapShapItems(items: MLServiceShapItem[] | undefined): ShapContribution[] {
  if (!items || items.length === 0) return [];
  return items.map(item => ({
    feature: item.feature,
    value: item.raw_value ?? item.transformed_value,
    impact: Number(item.shap_value.toFixed(4)),
    direction: item.direction,
    transformedValue: Number(item.transformed_value.toFixed(4)),
  }));
}

/**
 * Runs genuine asynchronous ML inference and SHAP TreeExplainer explanations via the
 * FastAPI ML service (proxied through Express /api/ml/predict-and-explain).
 *
 * Throws MLServiceUnavailableError if the ML service is down — NEVER silently fabricates predictions.
 */
export async function runInferenceAsync(
  features: ExtractedFeatures,
  age: number,
  primaryModelKey: MLModelKey = 'rf_combined',
  taskProtocol: TaskProtocol = 'balladeer-battery',
  options?: {
    companionModelKey?: MLModelKey | null;
    rawOverrides?: Record<string, number | null | undefined>;
    customThreshold?: number;
    topK?: number;
    signal?: AbortSignal;
  }
): Promise<MLPrediction> {
  const isBalladeerAligned = taskProtocol !== 'video-testbed';
  const resolvedPrimary: MLModelKey =
    !isBalladeerAligned && primaryModelKey === 'rf_combined' ? 'rf_gaze' : primaryModelKey;

  const record = mapExtractedFeaturesToModelRecord(features, age, options?.rawOverrides);

  const companionKey: MLModelKey | null =
    options?.companionModelKey !== undefined
      ? options.companionModelKey
      : resolvedPrimary === 'rf_combined' && isBalladeerAligned
        ? 'xgb_behaviour'
        : null;

  const [primaryResp, companionResp] = await Promise.all([
    predictAndExplainModel(resolvedPrimary, [record], {
      topK: options?.topK ?? 10,
      includeTransformed: true,
      signal: options?.signal,
    }),
    companionKey
      ? predictAndExplainModel(companionKey, [record], {
          topK: 6,
          includeTransformed: false,
          signal: options?.signal,
        })
      : Promise.resolve(null),
  ]);

  const pRes = primaryResp.results[0];
  const pExp = primaryResp.explanations?.[0];

  const effectiveThreshold = options?.customThreshold ?? pRes.threshold;
  const isPositive = pRes.score >= effectiveThreshold;
  const probAdhd =
    pRes.score_type === 'predict_proba'
      ? pRes.score
      : sigmoid(pRes.score);
  const confidence = Number((isPositive ? probAdhd : 1 - probAdhd).toFixed(3));

  let secondaryModel: SecondaryModelPrediction | undefined;
  if (companionResp && companionKey) {
    const sRes = companionResp.results[0];
    const sExp = companionResp.explanations?.[0];
    const sThreshold = options?.customThreshold ?? sRes.threshold;
    const sPositive = sRes.score >= sThreshold;
    const sProb =
      sRes.score_type === 'predict_proba' ? sRes.score : sigmoid(sRes.score);

    secondaryModel = {
      modelKey: companionKey,
      modelName: MODEL_DISPLAY_NAMES[companionKey] || companionKey,
      predictedClass: sPositive ? 'ADHD' : 'Control',
      probabilityADHD: Number(sProb.toFixed(4)),
      score: Number(sRes.score.toFixed(4)),
      scoreType: sRes.score_type,
      threshold: sThreshold,
      confidence: Number((sPositive ? sProb : 1 - sProb).toFixed(3)),
      benchmarkSummary:
        companionKey === 'xgb_behaviour'
          ? 'BALLADEER CV · ROC-AUC 0.703 · PR-AUC 0.653'
          : `${companionResp.model_family} (${companionResp.feature_set}, ${companionResp.n_features}f)`,
      strengthNote:
        companionKey === 'xgb_behaviour'
          ? 'Fitted 33-feature Behaviour XGBoost pipeline (unaffected by webcam gaze dropouts; genuine TreeExplainer log-odds SHAP).'
          : `Fitted ${companionResp.n_features}-feature ${companionResp.model_family} comparison pipeline.`,
      shapOutputScale: sExp?.output_scale,
      shapBaseValue: sExp?.base_value,
      shapAdditivityError: sExp?.additivity_error,
      missingFeaturesImputedCount: sRes.missing_features_imputed_count,
      shapTopContributions: mapShapItems(sExp?.top_contributions),
    };
  }

  return {
    modelKey: resolvedPrimary,
    predictedClass: isPositive ? 'ADHD' : 'Control',
    confidence,
    probabilityADHD: Number(probAdhd.toFixed(4)),
    score: Number(pRes.score.toFixed(4)),
    scoreType: pRes.score_type,
    threshold: effectiveThreshold,
    modelUsed: MODEL_DISPLAY_NAMES[resolvedPrimary] || resolvedPrimary,
    featureAlignment: isBalladeerAligned
      ? 'BALLADEER-Aligned (Gaze + Behaviour)'
      : 'Phase 1 Video Testbed (Gaze-Only Exploratory)',
    inferenceSource: 'python-ml-service',
    shapOutputScale: pExp?.output_scale ?? null,
    shapBaseValue: pExp?.base_value,
    shapAdditivityError: pExp?.additivity_error,
    explainerType: primaryResp.explainer_type ?? null,
    explanationNote: primaryResp.explanation_note,
    missingFeaturesImputedCount: pRes.missing_features_imputed_count,
    ageAdjustedResiduals: pRes.transformed_features || {},
    shapTopContributions: mapShapItems(pExp?.top_contributions),
    secondaryModel,
  };
}

/**
 * Evaluates a feature-level signal degradation stress scenario through the genuine Python ML
 * service (comparing gaze-only vs gaze+interruption models). Never fabricates outputs if offline.
 * Note: For genuine raw-sample removal (random & 2-second segment loss), use runRawSampleDegradationAsync().
 */
export async function runDegradationComparisonAsync(
  features: ExtractedFeatures,
  age: number,
  lossLevelPercent: number,
  lossType: 'fragmented' | 'block' = 'fragmented',
  gazeModelKey: MLModelKey = 'rf_gaze',
  gazeIntModelKey: MLModelKey = 'rf_gaze_int',
  signal?: AbortSignal
): Promise<{
  lossLevelPercent: number;
  lossType: 'fragmented' | 'block';
  sqiScore: number;
  gazeOnlyPrediction: MLPrediction;
  gazePlusIntPrediction: MLPrediction;
}> {
  const frac = Math.max(0, Math.min(0.9, lossLevelPercent / 100));
  const perturbed: ExtractedFeatures = { ...features };

  if (lossType === 'fragmented') {
    perturbed.et_dwell_sd_s = Number((features.et_dwell_sd_s * (1 + frac * 1.1)).toFixed(3));
    perturbed.et_dwell_cv = Number((features.et_dwell_cv * (1 + frac * 1.4)).toFixed(3));
    perturbed.interruption_frequency_per_min = Number(
      (features.interruption_frequency_per_min + frac * 15).toFixed(2)
    );
  } else {
    perturbed.total_gap_time_s = Number((features.total_gap_time_s + frac * 60).toFixed(1));
    perturbed.longest_gap_s = Number(Math.max(features.longest_gap_s, frac * 18).toFixed(2));
  }

  const simTotal = 279;
  const validSecs = Math.max(10, simTotal * (1 - frac));
  const simLongestGap = Math.max(perturbed.longest_gap_s, lossType === 'block' ? frac * 20 : 2.5);
  const rLoss = (simTotal - validSecs) / simTotal;
  const cValid = 1.0;
  const sStability = Math.max(0, 1 - simLongestGap / 60);
  const sqiScore = Number(((1 / 3) * (1 - rLoss) + (1 / 3) * cValid + (1 / 3) * sStability).toFixed(2));

  const [gazeOnlyPrediction, gazePlusIntPrediction] = await Promise.all([
    runInferenceAsync(perturbed, age, gazeModelKey, 'video-testbed', {
      companionModelKey: null,
      signal,
    }),
    runInferenceAsync(perturbed, age, gazeIntModelKey, 'video-testbed', {
      companionModelKey: null,
      signal,
    }),
  ]);

  return {
    lossLevelPercent,
    lossType,
    sqiScore,
    gazeOnlyPrediction,
    gazePlusIntPrediction,
  };
}

// ============================================================================
// STAGE 4: AUTHORITATIVE FEATURE EXTRACTION, COMPATIBILITY & RAW-SAMPLE DEGRADATION
// ============================================================================

export interface SyntheticGazeRecordingMeta {
  id: string;
  title: string;
  description: string;
  source_type: string;
  is_real_participant: boolean;
  age: number;
  sampling_hz: number;
  nominal_duration_s: number;
  n_samples: number;
  baseline_sqi: number;
  baseline_gaps: number;
}

export interface AuthorizedReferenceProfile {
  id: string;
  title: string;
  description: string;
  source_type: 'authorized_reference';
  is_real_participant: false;
  age: number;
  n_features: number;
  features: Record<string, number>;
}

export interface DemoRecordingsResponse {
  privacy_notice: string;
  synthetic_gaze_recordings: SyntheticGazeRecordingMeta[];
  authorized_reference_profiles: AuthorizedReferenceProfile[];
}

export async function fetchDemoRecordings(signal?: AbortSignal): Promise<DemoRecordingsResponse> {
  const resp = await apiFetch('/api/ml/demo-recordings', { signal });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new MLServiceUnavailableError(
      data.error || data.detail || `Failed to load demo recordings (HTTP ${resp.status})`,
      resp.status
    );
  }
  return data as DemoRecordingsResponse;
}

export interface Stage4ExtractRequest {
  age: number;
  gaze_samples: Array<{
    t: number;
    col?: number;
    row?: number;
    x?: number;
    y?: number;
    valid?: boolean;
  }>;
  robots_blocks?: Array<{
    block: 1 | 2 | 3 | 4;
    speed: number;
    omissions: number;
    commissions: number;
  }>;
  robots_max_bots?: number[];
  slackline_events?: Array<{
    level: 1 | 6 | 11;
    reacted: boolean;
    correct: boolean;
    duplicated: boolean;
    rt: number | null;
    flags: number[];
    focus: boolean;
    time: number;
  }>;
  timestamp_unit?: 'seconds' | 'milliseconds';
  sampling_hz?: number;
  acquisition_source?:
    | 'balladeer_60hz'
    | 'synthetic_balladeer_60hz'
    | 'live_webcam'
    | 'cursor_demo'
    | 'authorized_reference';
  task_protocol?: string;
  nominal_duration_s?: number;
  abbreviated_demo?: boolean;
  target_model?: MLModelKey;
  companion_model?: MLModelKey | null;
  run_inference?: boolean;
  top_k?: number;
  guest_mode?: boolean;
}

export interface Stage4ExtractResponse {
  extractor_source: string;
  protocol_constants: Record<string, number>;
  quality: import('../types').QualityAdaptationReport;
  extracted_features: Record<string, number | null>;
  compatibility: import('../types').AssessmentCompatibilityReport;
  companion_compatibility: import('../types').AssessmentCompatibilityReport | null;
  inference: MLPredictAndExplainResponse | null;
  companion_inference: MLPredictAndExplainResponse | null;
}

export async function extractFeaturesAndValidateAsync(
  payload: Stage4ExtractRequest,
  signal?: AbortSignal
): Promise<Stage4ExtractResponse> {
  let resp: Response;
  try {
    resp = await apiFetch('/api/ml/extract-features', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      credentials: payload.guest_mode ? 'omit' : 'include',
      signal,
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
    throw new MLServiceUnavailableError(
      `Feature extraction request failed: ${err?.message || 'network error'}`,
      503
    );
  }
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new MLServiceUnavailableError(
      data.error || data.detail || `Feature extraction error (HTTP ${resp.status})`,
      resp.status
    );
  }
  return data as Stage4ExtractResponse;
}

/**
 * Convert a validated /api/ml/extract-features inference pair into the standard MLPrediction shape.
 */
export function buildPredictionFromServiceResponse(
  primaryResp: MLPredictAndExplainResponse,
  companionResp: MLPredictAndExplainResponse | null,
  taskProtocol: TaskProtocol
): MLPrediction {
  const pRes = primaryResp.results[0];
  const pExp = primaryResp.explanations?.[0];
  const isPositive = pRes.score >= pRes.threshold;
  const probAdhd = pRes.score_type === 'predict_proba' ? pRes.score : sigmoid(pRes.score);
  const confidence = Number((isPositive ? probAdhd : 1 - probAdhd).toFixed(3));

  let secondaryModel: SecondaryModelPrediction | undefined;
  if (companionResp && companionResp.results.length > 0) {
    const sRes = companionResp.results[0];
    const sExp = companionResp.explanations?.[0];
    const sPositive = sRes.score >= sRes.threshold;
    const sProb = sRes.score_type === 'predict_proba' ? sRes.score : sigmoid(sRes.score);
    const companionKey = companionResp.model_name;

    secondaryModel = {
      modelKey: companionKey,
      modelName: MODEL_DISPLAY_NAMES[companionKey] || companionKey,
      predictedClass: sPositive ? 'ADHD' : 'Control',
      probabilityADHD: Number(sProb.toFixed(4)),
      score: Number(sRes.score.toFixed(4)),
      scoreType: sRes.score_type,
      threshold: sRes.threshold,
      confidence: Number((sPositive ? sProb : 1 - sProb).toFixed(3)),
      benchmarkSummary:
        companionKey === 'xgb_behaviour'
          ? 'BALLADEER 5-Fold CV · ROC-AUC 0.703 · PR-AUC 0.653'
          : `${companionResp.model_family} (${companionResp.feature_set}, ${companionResp.n_features}f)`,
      strengthNote:
        companionKey === 'xgb_behaviour'
          ? 'Fitted 33-feature Behaviour XGBoost pipeline computed from authoritative feature_extraction.py.'
          : `Fitted ${companionResp.n_features}-feature ${companionResp.model_family} comparison pipeline.`,
      shapOutputScale: sExp?.output_scale,
      shapBaseValue: sExp?.base_value,
      shapAdditivityError: sExp?.additivity_error,
      missingFeaturesImputedCount: sRes.missing_features_imputed_count,
      shapTopContributions: mapShapItems(sExp?.top_contributions),
    };
  }

  return {
    modelKey: primaryResp.model_name,
    predictedClass: isPositive ? 'ADHD' : 'Control',
    confidence,
    probabilityADHD: Number(probAdhd.toFixed(4)),
    score: Number(pRes.score.toFixed(4)),
    scoreType: pRes.score_type,
    threshold: pRes.threshold,
    modelUsed: MODEL_DISPLAY_NAMES[primaryResp.model_name] || primaryResp.model_name,
    featureAlignment:
      taskProtocol !== 'video-testbed'
        ? 'BALLADEER-Aligned (Gaze + Behaviour)'
        : 'Phase 1 Video Testbed (Gaze-Only Exploratory)',
    inferenceSource: 'python-ml-service',
    shapOutputScale: pExp?.output_scale ?? null,
    shapBaseValue: pExp?.base_value,
    shapAdditivityError: pExp?.additivity_error,
    explainerType: primaryResp.explainer_type ?? null,
    explanationNote: primaryResp.explanation_note,
    missingFeaturesImputedCount: pRes.missing_features_imputed_count,
    ageAdjustedResiduals: pRes.transformed_features || {},
    shapTopContributions: mapShapItems(pExp?.top_contributions),
    secondaryModel,
  };
}

export interface RawSampleDegradationModelSummary {
  model_name: MLModelKey;
  model_family: 'RF' | 'XGB';
  feature_set: 'gaze' | 'gaze+int';
  n_features: number;
  threshold: number;
  output_scale: 'probability' | 'log_odds' | null;
  baseline: {
    score: number;
    probability_adhd: number;
    predicted_label: 'ADHD' | 'Control';
    prediction: number;
    missing_features_imputed_count: number;
    shap_base_value: number | null;
    shap_additivity_error: number | null;
    interruption_shap_share: number | null;
    top_contributions: MLServiceShapItem[];
  };
  degraded: {
    score: number;
    probability_adhd: number;
    predicted_label: 'ADHD' | 'Control';
    prediction: number;
    missing_features_imputed_count: number;
    shap_base_value: number | null;
    shap_additivity_error: number | null;
    interruption_shap_share: number | null;
    top_contributions: MLServiceShapItem[];
  };
  score_delta: number;
  prediction_flipped: boolean;
  top_shap_shifts: Array<{
    feature: string;
    group: 'gaze' | 'interruption';
    baseline_shap: number;
    degraded_shap: number;
    delta_shap: number;
    abs_delta_shap: number;
    baseline_value: number | null;
    degraded_value: number | null;
  }>;
}

export interface RawSampleDegradationResponse {
  evidence_category: 'newly_executed_degradation_experiment';
  experiment_note: string;
  config: {
    recording: SyntheticGazeRecordingMeta;
    age: number;
    loss_kind: 'random' | 'segment';
    loss_pct: number;
    seg_s: number;
    seed: number;
    models: MLModelKey[];
  };
  quality: {
    baseline: Record<string, number>;
    degraded: Record<string, number>;
    sqi_delta: number;
  };
  visualization: {
    duration_s: number;
    original_sample_count: number;
    degraded_sample_count: number;
    samples_removed: number;
    actual_removed_pct: number;
    timeline_bins: Array<{
      t_start: number;
      t_end: number;
      original_samples: number;
      degraded_samples: number;
      retained_ratio: number;
    }>;
    original_points: Array<{ t: number; col: number; row: number }>;
    degraded_points: Array<{ t: number; col: number; row: number }>;
    top_degraded_gaps: Array<{ start: number; end: number; duration: number }>;
  };
  feature_deltas: Array<{
    feature: string;
    group: 'gaze' | 'interruption';
    baseline: number | null;
    degraded: number | null;
    delta: number | null;
    pct_change: number | null;
  }>;
  models: Record<string, RawSampleDegradationModelSummary>;
}

export async function runRawSampleDegradationAsync(
  params: {
    age: number;
    loss_kind: 'random' | 'segment';
    loss_pct: number;
    seed: number;
    seg_s?: number;
    recording_id?: string;
    raw_samples?: Array<{ t: number; col?: number; row?: number; x?: number; y?: number; valid?: boolean }>;
    timestamp_unit?: 'seconds' | 'milliseconds';
    models?: MLModelKey[];
    top_k?: number;
  },
  signal?: AbortSignal
): Promise<RawSampleDegradationResponse> {
  let resp: Response;
  try {
    resp = await apiFetch('/api/ml/degrade-and-evaluate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seg_s: 2.0,
        models: ['rf_gaze', 'rf_gaze_int', 'xgb_gaze', 'xgb_gaze_int'],
        top_k: 10,
        ...params,
      }),
      signal,
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
    throw new MLServiceUnavailableError(
      `Raw-sample degradation request failed: ${err?.message || 'network error'}`,
      503
    );
  }
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new MLServiceUnavailableError(
      data.error || data.detail || `Raw-sample degradation error (HTTP ${resp.status})`,
      resp.status
    );
  }
  return data as RawSampleDegradationResponse;
}
