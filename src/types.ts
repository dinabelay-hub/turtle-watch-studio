export type SessionStatus =
  | 'CREATED'
  | 'PREPARING'
  | 'READY'
  | 'RECORDING'
  | 'FINALIZING'
  | 'COMPLETED'
  | 'PAUSED'
  | 'INTERRUPTED'
  | 'ABORTED'
  | 'FAILED';

export type UserRole = 'participant' | 'researcher' | 'admin';

export interface ActiveUserProfile {
  name: string;
  email?: string;
  participantId?: string;
  role: UserRole;
  isGuestParticipant?: boolean;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  role: UserRole;
  actorName?: string;
  action: string;
  detail: string;
}

export type ClinicalGroup = 'ADHD' | 'Control' | 'Unknown';

export type TaskProtocol =
  | 'balladeer-battery'
  | 'attention-robots'
  | 'attention-slackline'
  | 'video-testbed';

export interface OcularEyeData {
  detected: boolean;
  pupilX: number;
  pupilY: number;
  blink: boolean;
}

export interface GazePoint {
  t: number;          // timestamp in milliseconds from start
  videoTime: number;  // playback position in seconds
  x: number;          // normalized X [0, 1]
  y: number;          // normalized Y [0, 1]
  valid: boolean;     // whether eye tracker detected eyes
  confidence: number; // 0 to 1
  pupilSize?: number;
  leftEye?: OcularEyeData;
  rightEye?: OcularEyeData;
  trackingEngine?: 'WebGazer' | 'IrisVision' | 'Simulated' | 'RealEye' | 'MediaPipe3D';
  yawDeg?: number;
  pitchDeg?: number;
  // Optional BALLADEER ROI coordinates when recorded inside a gamified task
  roiRow?: number;
  roiCol?: number;
  onTargetRoi?: boolean;
}

export interface InterruptionEvent {
  start: number;      // seconds from start
  end: number;
  duration: number;   // in seconds
  reason: string;
}

export interface SignalQualityIndex {
  score: number;      // 0 - 1 (Equation 4.1)
  rLoss: number;      // share of session without gaze
  cValid: number;     // proportion of session reached
  sStability: number; // 1 - g_max/60s clipped [0, 1]
  rating: 'EXCELLENT' | 'ADEQUATE' | 'DEGRADED' | 'UNRELIABLE';
  // RQ2 Fragmentation metric (short fragmented gaps split dwells and hurt RF/XGBoost more than block gaps)
  fragmentationRatePerMin?: number;
  fragmentationRisk?: 'LOW' | 'MODERATE' | 'HIGH';
}

export interface RobotsBlockRecord {
  block: 1 | 2 | 3 | 4;
  speed: number;       // robots processed per row/block (velocidadTrabajoBloque{b})
  omissions: number;   // missed targets in block (omisionBloque{b})
  commissions: number; // false-alarm clicks in block (comisionBloque{b})
}

export interface SlacklineEventRecord {
  level: 1 | 6 | 11;
  reacted: boolean;
  correct: boolean;
  duplicated: boolean;
  rt: number | null;   // seconds
  flags: number[];     // [-1] for no-flag press
  focus: boolean;      // gaze on Target ROI at press
  time: number;        // generalTime in seconds from task start
}

export type EvidenceCategory =
  | 'cv_benchmark'
  | 'deployed_model_prediction'
  | 'newly_executed_degradation_experiment'
  | 'simulated_wearable'
  | 'unvalidated_live_webcam'
  | 'incompatible_blocked';

export interface AssessmentCompatibilityReport {
  compatible: boolean;
  compatibility_tier:
    | 'authorized_reference_demo'
    | 'balladeer_compatible'
    | 'live_webcam_unvalidated'
    | 'incompatible';
  evidence_category: EvidenceCategory;
  target_model: string;
  feature_set: string;
  present_feature_count: number;
  required_feature_count: number;
  feature_coverage_ratio: number;
  missing_features: string[];
  robots_blocks_present: number[];
  slackline_levels_present: number[];
  warnings: string[];
  blocking_reasons: string[];
}

export interface QualityAdaptationReport {
  mode: 'balladeer_original_60hz' | 'live_webcam_unvalidated';
  original_research_sqi: Record<string, number>;
  webcam_adapted_sqi: Record<string, number> | null;
  effective_sampling_hz: number;
  declared_sampling_hz: number;
  interruption_threshold_s: number;
  original_interruption_threshold_s?: number;
  is_balladeer_hardware_equivalent: boolean;
  adaptation_note: string;
}

export interface BehavioralTaskMetrics {
  taskType: 'attention-robots' | 'attention-slackline' | 'balladeer-battery';
  // Attention Robots behavioral features (beh_rb_*)
  hits?: number;
  totalTargets?: number;
  commissions?: number;      // false-positive clicks on distractors
  omissions?: number;        // missed targets on completed rows
  accuracyPct?: number;      // overall task accuracy %
  rowsCompleted?: number;
  totalRows?: number;
  speedSdSeconds?: number;   // beh_rb_speed_sd
  meanInterClickMs?: number;
  // Canonical 4-block Robots records & maxBots array for authoritative Python feature_extraction.py
  robotsBlocks?: RobotsBlockRecord[];
  robotsMaxBots?: number[];
  // Attention Slackline behavioral & ROI features (beh_sl_* / et_sl_*)
  trialsCompleted?: number;
  totalTrials?: number;
  rtMeanMs?: number;         // mean reaction time on correct matches
  rtSdMs?: number;           // reaction time variability (key ADHD marker)
  focusRatio?: number;       // et_sl_all_focus_ratio (0 - 1 gaze-on-flag ROI ratio)
  slacklineLevelsPresent?: number[];
  slacklineEvents?: SlacklineEventRecord[];
  abbreviatedDemo?: boolean;
  // Per-stage breakdown when running Full BALLADEER Battery (Robots -> Slackline)
  robotsSummary?: {
    hits: number;
    commissions: number;
    omissions: number;
    accuracyPct: number;
    speedSdSeconds: number;
  };
  slacklineSummary?: {
    hits: number;
    commissions: number;
    omissions: number;
    accuracyPct: number;
    rtMeanMs: number;
    rtSdMs: number;
    focusRatio: number;
  };
}

export interface ExtractedFeatures {
  // Gaze: dwell (Table 4.7)
  et_dwell_mean_s: number;
  et_dwell_sd_s: number;
  et_dwell_cv: number;
  et_dwell_max_s: number;
  short_dwell_ratio: number;

  // Gaze: exploration
  et_row_sd: number;
  spatial_entropy: number;

  // Gaze: transitions
  et_trans_dist_mean: number;
  et_trans_dist_sd: number;
  direction_entropy: number;

  // Gaze: time course
  et_dwell_rate_change: number;
  et_dwells_per_min_q1: number;

  // Interruption features (Naturally occurring tracking interruptions - RQ1)
  interruption_frequency_per_min: number;
  mean_interruption_duration_s: number;
  total_gap_time_s: number;
  longest_gap_s: number;

  // BALLADEER Behavioral & Slackline ROI features (populated during gamified tasks)
  beh_accuracy_pct?: number;
  beh_commissions?: number;
  beh_omissions?: number;
  beh_speed_sd_s?: number;
  beh_rt_mean_ms?: number;
  beh_rt_sd_ms?: number;
  et_sl_focus_ratio?: number;
}

export type MLModelKey =
  | 'rf_combined'
  | 'xgb_behaviour'
  | 'svm_gaze'
  | 'lr_gaze'
  | 'rf_gaze'
  | 'xgb_gaze'
  | 'rf_gaze_int'
  | 'xgb_gaze_int';

export interface ShapContribution {
  feature: string;
  value: number;
  impact: number;
  direction: 'ADHD' | 'Control';
  transformedValue?: number;
}

export interface SecondaryModelPrediction {
  modelKey?: MLModelKey;
  modelName: string;
  predictedClass: 'ADHD' | 'Control';
  probabilityADHD: number;
  score?: number;
  scoreType?: 'predict_proba' | 'decision_function';
  threshold?: number;
  confidence: number;
  benchmarkSummary: string;
  strengthNote: string;
  shapOutputScale?: 'probability' | 'log_odds';
  shapBaseValue?: number;
  shapAdditivityError?: number;
  missingFeaturesImputedCount?: number;
  shapTopContributions: ShapContribution[];
}

export interface MLPrediction {
  modelKey?: MLModelKey;
  predictedClass: 'ADHD' | 'Control';
  confidence: number;
  probabilityADHD: number;
  score?: number;
  scoreType?: 'predict_proba' | 'decision_function';
  threshold?: number;
  modelUsed: string;
  featureAlignment: 'BALLADEER-Aligned (Gaze + Behaviour)' | 'Phase 1 Video Testbed (Gaze-Only Exploratory)';
  inferenceSource?: 'python-ml-service';
  shapOutputScale?: 'probability' | 'log_odds' | null;
  shapBaseValue?: number;
  shapAdditivityError?: number;
  explainerType?: string | null;
  explanationNote?: string;
  missingFeaturesImputedCount?: number;
  ageAdjustedResiduals: Record<string, number>;
  shapTopContributions: ShapContribution[];
  secondaryModel?: SecondaryModelPrediction;
}

export interface AssessmentSession {
  id: string;
  participantId: string;
  participantAge: number;
  participantGender: 'M' | 'F';
  clinicalGroup?: ClinicalGroup;
  status: SessionStatus;
  taskProtocol?: TaskProtocol;
  evidenceCategory?: EvidenceCategory;
  compatibilityReport?: AssessmentCompatibilityReport;
  qualityReport?: QualityAdaptationReport;
  authoritativeFeatures?: Record<string, number | null>;
  videoId: string;
  videoTitle: string;
  createdAt: string;
  durationSeconds: number;
  validGazeSeconds: number;
  totalGazeSamples: number;
  interruptionCount: number;
  longestGapSeconds: number;
  sqi: SignalQualityIndex;
  extractedFeatures: ExtractedFeatures;
  behavioralMetrics?: BehavioralTaskMetrics;
  modelInference?: MLPrediction;
  inferenceError?: string;
  interruptions: InterruptionEvent[];
  gazePointsSummary?: Array<{ t: number; x: number; y: number; valid: boolean }>;
  notes?: string;
  createdByRole?: UserRole;
  createdByName?: string;
  stateHistory?: Array<{ status: SessionStatus; at: string }>;
}

export interface CalibrationTarget {
  id: number;
  x: number; // percentage 0 - 100
  y: number; // percentage 0 - 100
  calibrated: boolean;
}
