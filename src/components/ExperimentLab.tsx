import React, { useEffect, useMemo, useState } from 'react';
import {
  AssessmentSession,
  ExtractedFeatures,
  MLModelKey,
  MLPrediction,
  SignalQualityIndex,
} from '../types';
import {
  AuthorizedReferenceProfile,
  fetchDemoRecordings,
  fetchMLHealth,
  fetchMLModels,
  MLHealthResponse,
  MLModelInfo,
  MODEL_DISPLAY_NAMES,
  runInferenceAsync,
} from '../services/mlModel';
import { RawSampleDegradationLab } from './RawSampleDegradationLab';
import { api } from '../services/api';
import {
  UploadCloud,
  Sliders,
  RotateCcw,
  Save,
  FileSpreadsheet,
  TrendingUp,
  TrendingDown,
  CheckCircle2,
  Sparkles,
  AlertTriangle,
  Database,
  Download,
  Loader2,
  RefreshCw,
  Cpu,
} from 'lucide-react';

interface ExperimentLabProps {
  sessions: AssessmentSession[];
  onSessionSaved: () => void;
  onLogAction?: (action: string, detail: string) => void;
}

interface ExperimentState {
  label: string;
  participantId: string;
  age: number;
  gender: 'M' | 'F';
  validGazePct: number;
  threshold: number;
  features: ExtractedFeatures;
  rawOverrides?: Record<string, number>;
}

const DEFAULT_MODEL_THRESHOLDS: Record<MLModelKey, number> = {
  rf_combined: 0.41,
  xgb_behaviour: 0.5,
  svm_gaze: 0.0,
  lr_gaze: 0.5,
  rf_gaze: 0.41,
  xgb_gaze: 0.5,
  rf_gaze_int: 0.41,
  xgb_gaze_int: 0.5,
};

const SLIDER_TO_RAW_ALIASES: Partial<Record<keyof ExtractedFeatures, string[]>> = {
  et_dwell_mean_s: ['et_dwell_mean_s'],
  et_dwell_sd_s: ['et_dwell_sd_s'],
  et_dwell_cv: ['et_dwell_cv'],
  et_dwell_max_s: ['et_dwell_max_s'],
  short_dwell_ratio: ['et_short_dwell_ratio'],
  et_row_sd: ['et_row_sd'],
  spatial_entropy: ['et_spatial_entropy'],
  et_trans_dist_mean: ['et_trans_dist_mean'],
  et_trans_dist_sd: ['et_trans_dist_sd'],
  direction_entropy: ['et_direction_entropy'],
  et_dwell_rate_change: ['et_dwell_rate_change'],
  et_dwells_per_min_q1: ['et_dwells_per_min_q1'],
  interruption_frequency_per_min: ['int_gaps_per_min'],
  mean_interruption_duration_s: ['int_gap_mean_s'],
  longest_gap_s: ['int_gap_max_s'],
  et_sl_focus_ratio: ['et_sl_all_focus_ratio', 'et_sl_l11_focus_ratio'],
  beh_speed_sd_s: ['beh_rb_speed_sd'],
  beh_commissions: ['beh_rb_commissions_total'],
  beh_omissions: ['beh_rb_omissions_total'],
  beh_rt_mean_ms: ['beh_sl_all_rt_mean'],
  beh_rt_sd_ms: ['beh_sl_all_rt_sd'],
};

const META_CSV_KEYS = new Set([
  'age',
  'age2',
  'Age',
  'participantAge',
  'participantId',
  'participant_id',
  'subject_id',
  'id',
  'gender',
  'participantGender',
  'validGazePct',
  'valid_gaze_pct',
]);

const SAMPLE_PRESETS: Record<string, ExperimentState> = {
  adhd_sample: {
    label: 'BALLADEER Sample · ADHD-Related Pattern (Age 10)',
    participantId: 'BLD-EXP-104',
    age: 10,
    gender: 'M',
    validGazePct: 74,
    threshold: 0.41,
    features: {
      et_dwell_mean_s: 0.34,
      et_dwell_sd_s: 0.56,
      et_dwell_cv: 1.38,
      et_dwell_max_s: 2.8,
      short_dwell_ratio: 0.44,
      et_row_sd: 1.65,
      spatial_entropy: 2.35,
      et_trans_dist_mean: 3.6,
      et_trans_dist_sd: 1.9,
      direction_entropy: 2.1,
      et_dwell_rate_change: -0.34,
      et_dwells_per_min_q1: 42,
      interruption_frequency_per_min: 11.2,
      mean_interruption_duration_s: 1.4,
      total_gap_time_s: 31,
      longest_gap_s: 4.8,
      beh_accuracy_pct: 68,
      beh_commissions: 6,
      beh_omissions: 5,
      beh_speed_sd_s: 1.85,
      beh_rt_mean_ms: 615,
      beh_rt_sd_ms: 285,
      et_sl_focus_ratio: 0.48,
    },
  },
  control_sample: {
    label: 'BALLADEER Sample · Typical Control Profile (Age 13)',
    participantId: 'BLD-EXP-209',
    age: 13,
    gender: 'F',
    validGazePct: 91,
    threshold: 0.41,
    features: {
      et_dwell_mean_s: 0.48,
      et_dwell_sd_s: 0.24,
      et_dwell_cv: 0.58,
      et_dwell_max_s: 1.65,
      short_dwell_ratio: 0.16,
      et_row_sd: 3.45,
      spatial_entropy: 3.35,
      et_trans_dist_mean: 7.4,
      et_trans_dist_sd: 2.6,
      direction_entropy: 2.65,
      et_dwell_rate_change: 0.04,
      et_dwells_per_min_q1: 35,
      interruption_frequency_per_min: 2.8,
      mean_interruption_duration_s: 0.7,
      total_gap_time_s: 9,
      longest_gap_s: 1.4,
      beh_accuracy_pct: 94,
      beh_commissions: 1,
      beh_omissions: 1,
      beh_speed_sd_s: 0.58,
      beh_rt_mean_ms: 470,
      beh_rt_sd_ms: 112,
      et_sl_focus_ratio: 0.86,
    },
  },
  fragmented_rq2: {
    label: 'RQ2 Stress Case · High Gaze Fragmentation (Age 9)',
    participantId: 'BLD-RQ2-312',
    age: 9,
    gender: 'M',
    validGazePct: 54,
    threshold: 0.41,
    features: {
      et_dwell_mean_s: 0.29,
      et_dwell_sd_s: 0.47,
      et_dwell_cv: 1.24,
      et_dwell_max_s: 2.1,
      short_dwell_ratio: 0.52,
      et_row_sd: 2.55,
      spatial_entropy: 2.75,
      et_trans_dist_mean: 5.1,
      et_trans_dist_sd: 2.2,
      direction_entropy: 2.3,
      et_dwell_rate_change: -0.18,
      et_dwells_per_min_q1: 44,
      interruption_frequency_per_min: 18.5,
      mean_interruption_duration_s: 0.9,
      total_gap_time_s: 48,
      longest_gap_s: 3.2,
      beh_accuracy_pct: 89,
      beh_commissions: 1,
      beh_omissions: 1,
      beh_speed_sd_s: 0.82,
      beh_rt_mean_ms: 515,
      beh_rt_sd_ms: 145,
      et_sl_focus_ratio: 0.62,
    },
  },
};

function parseCsvRows(csvText: string): Array<Record<string, string>> {
  const lines = csvText
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map(h => h.trim().replace(/^"|"$/g, ''));
  return lines.slice(1).map(line => {
    const values = line.split(',').map(v => v.trim().replace(/^"|"$/g, ''));
    const row: Record<string, string> = {};
    headers.forEach((h, i) => {
      row[h] = values[i] ?? '';
    });
    return row;
  });
}

function numFrom(row: Record<string, unknown>, keys: string[], fallback: number): number {
  for (const k of keys) {
    const val = row[k];
    if (val !== undefined && val !== '' && !Number.isNaN(Number(val))) {
      return Number(val);
    }
  }
  return fallback;
}

function rowToExperimentState(row: Record<string, unknown>, label: string): ExperimentState {
  const base = SAMPLE_PRESETS.control_sample;
  const age = Math.min(25, Math.max(6, Math.round(numFrom(row, ['age', 'participantAge', 'Age'], 11))));
  const participantId = String(
    row.participantId ?? row.participant_id ?? row.subject_id ?? row.id ?? `IMP-${Math.floor(100 + Math.random() * 900)}`
  );
  const validGazePct = Math.min(
    100,
    Math.max(10, Math.round(numFrom(row, ['validGazePct', 'valid_gaze_pct'], 82)))
  );
  const dwellMean = numFrom(row, ['et_dwell_mean_s'], base.features.et_dwell_mean_s);
  const dwellSd = numFrom(row, ['et_dwell_sd_s', 'dwell_sd'], base.features.et_dwell_sd_s);
  const dwellCv = numFrom(
    row,
    ['et_dwell_cv', 'dwell_cv'],
    dwellMean > 0 ? Number((dwellSd / dwellMean).toFixed(2)) : base.features.et_dwell_cv
  );

  const rawOverrides: Record<string, number> = {};
  for (const [k, rawVal] of Object.entries(row)) {
    if (META_CSV_KEYS.has(k)) continue;
    if (rawVal === undefined || rawVal === null || rawVal === '') continue;
    const parsedNum = Number(rawVal);
    if (Number.isFinite(parsedNum)) {
      rawOverrides[k] = parsedNum;
    }
  }

  const rtMeanRaw = numFrom(row, ['beh_rt_mean_ms', 'rt_mean_ms'], Number.NaN);
  const rtMeanSec = numFrom(row, ['beh_sl_all_rt_mean'], Number.NaN);
  const behRtMeanMs = Number.isFinite(rtMeanRaw)
    ? rtMeanRaw
    : Number.isFinite(rtMeanSec)
      ? Math.round(rtMeanSec * 1000)
      : 520;

  const rtSdRaw = numFrom(row, ['beh_rt_sd_ms', 'beh_sl_rt_sd'], Number.NaN);
  const rtSdSec = numFrom(row, ['beh_sl_all_rt_sd'], Number.NaN);
  const behRtSdMs = Number.isFinite(rtSdRaw)
    ? rtSdRaw
    : Number.isFinite(rtSdSec)
      ? Math.round(rtSdSec * 1000)
      : 165;

  return {
    label,
    participantId,
    age,
    gender: (String(row.gender ?? row.participantGender ?? 'M').toUpperCase().startsWith('F')
      ? 'F'
      : 'M') as 'M' | 'F',
    validGazePct,
    threshold: 0.41,
    features: {
      ...base.features,
      et_dwell_mean_s: dwellMean,
      et_dwell_sd_s: dwellSd,
      et_dwell_cv: dwellCv,
      et_dwell_max_s: numFrom(row, ['et_dwell_max_s'], base.features.et_dwell_max_s),
      short_dwell_ratio: numFrom(row, ['et_short_dwell_ratio', 'short_dwell_ratio'], base.features.short_dwell_ratio),
      et_row_sd: numFrom(row, ['et_row_sd', 'row_sd'], base.features.et_row_sd),
      spatial_entropy: numFrom(row, ['et_spatial_entropy', 'spatial_entropy'], base.features.spatial_entropy),
      et_trans_dist_mean: numFrom(row, ['et_trans_dist_mean'], base.features.et_trans_dist_mean),
      et_trans_dist_sd: numFrom(row, ['et_trans_dist_sd'], base.features.et_trans_dist_sd),
      direction_entropy: numFrom(row, ['et_direction_entropy', 'direction_entropy'], base.features.direction_entropy),
      et_dwell_rate_change: numFrom(row, ['et_dwell_rate_change'], base.features.et_dwell_rate_change),
      et_dwells_per_min_q1: numFrom(row, ['et_dwells_per_min_q1'], base.features.et_dwells_per_min_q1),
      interruption_frequency_per_min: numFrom(
        row,
        ['int_gaps_per_min', 'interruption_frequency_per_min', 'interruptions_per_min'],
        base.features.interruption_frequency_per_min
      ),
      mean_interruption_duration_s: numFrom(
        row,
        ['int_gap_mean_s', 'mean_interruption_duration_s'],
        base.features.mean_interruption_duration_s
      ),
      longest_gap_s: numFrom(row, ['int_gap_max_s', 'longest_gap_s', 'longestGapSeconds'], base.features.longest_gap_s),
      beh_accuracy_pct: numFrom(row, ['beh_accuracy_pct', 'accuracy_pct'], 84),
      beh_commissions: numFrom(row, ['beh_rb_commissions_total', 'beh_commissions', 'commissions'], 2),
      beh_omissions: numFrom(row, ['beh_rb_omissions_total', 'beh_omissions', 'omissions'], 2),
      beh_speed_sd_s: numFrom(row, ['beh_rb_speed_sd', 'beh_speed_sd_s'], 0.95),
      beh_rt_mean_ms: behRtMeanMs,
      beh_rt_sd_ms: behRtSdMs,
      et_sl_focus_ratio: numFrom(
        row,
        ['et_sl_all_focus_ratio', 'et_sl_l11_focus_ratio', 'et_sl_focus_ratio', 'focus_ratio'],
        0.72
      ),
    },
    rawOverrides: Object.keys(rawOverrides).length > 0 ? rawOverrides : undefined,
  };
}

export const ExperimentLab: React.FC<ExperimentLabProps> = ({
  sessions,
  onSessionSaved,
  onLogAction,
}) => {
  const [labMode, setLabMode] = useState<'raw-degradation' | 'feature-sensitivity'>('raw-degradation');
  const [baseline, setBaseline] = useState<ExperimentState>(SAMPLE_PRESETS.adhd_sample);
  const [exp, setExp] = useState<ExperimentState>(SAMPLE_PRESETS.adhd_sample);
  const [selectedModel, setSelectedModel] = useState<MLModelKey>('rf_combined');
  const [mlHealth, setMlHealth] = useState<MLHealthResponse | null>(null);
  const [mlModels, setMlModels] = useState<MLModelInfo[]>([]);
  const [refProfiles, setRefProfiles] = useState<AuthorizedReferenceProfile[]>([]);
  const [livePrediction, setLivePrediction] = useState<MLPrediction | null>(null);
  const [isInferring, setIsInferring] = useState<boolean>(true);
  const [inferenceError, setInferenceError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState<number>(0);
  const [uploadedRows, setUploadedRows] = useState<Array<Record<string, string>>>([]);
  const [selectedRowIdx, setSelectedRowIdx] = useState<number>(0);
  const [uploadBanner, setUploadBanner] = useState<string | null>(null);
  const [saveBanner, setSaveBanner] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchMLHealth().then(health => {
      if (active) setMlHealth(health);
    });
    fetchMLModels()
      .then(res => {
        if (active) setMlModels(res.models || []);
      })
      .catch(() => {
        // Error is surfaced through mlHealth and inference calls
      });
    fetchDemoRecordings()
      .then(res => {
        if (active) setRefProfiles(res.authorized_reference_profiles || []);
      })
      .catch(() => {
        // Ignore when offline
      });
    return () => {
      active = false;
    };
  }, [retryNonce]);

  const loadAuthorizedReference = (profile: AuthorizedReferenceProfile) => {
    const next = rowToExperimentState(
      {
        participantId: profile.id.toUpperCase(),
        age: profile.age,
        ...profile.features,
      },
      `Authorized Reference Demo · ${profile.title}`
    );
    next.rawOverrides = { ...profile.features };
    setBaseline(next);
    setExp(next);
    setSelectedModel('rf_combined');
    setUploadedRows([]);
    setUploadBanner(
      `Loaded ${profile.title} (${profile.n_features} exact BALLADEER reference columns · privacy-safe cohort median, zero real participant records).`
    );
    setSaveBanner(null);
    onLogAction?.('RESEARCH_DEMO_LOADED', `Loaded authorized reference profile ${profile.id}`);
  };

  const activeModelMeta = useMemo(
    () => mlModels.find(m => m.name === selectedModel),
    [mlModels, selectedModel]
  );

  const companionModelKey: MLModelKey | null = useMemo(() => {
    if (selectedModel === 'rf_combined') return 'xgb_behaviour';
    if (selectedModel === 'rf_gaze') return 'rf_gaze_int';
    if (selectedModel === 'xgb_gaze') return 'xgb_gaze_int';
    return null;
  }, [selectedModel]);

  const handleSelectModel = (nextModel: MLModelKey) => {
    setSelectedModel(nextModel);
    const metaThreshold =
      mlModels.find(m => m.name === nextModel)?.threshold ?? DEFAULT_MODEL_THRESHOLDS[nextModel];
    setExp(prev => ({ ...prev, threshold: metaThreshold }));
    setSaveBanner(null);
  };

  const loadPreset = (key: string) => {
    const preset = SAMPLE_PRESETS[key];
    if (!preset) return;
    setBaseline(preset);
    setExp(preset);
    setUploadedRows([]);
    setUploadBanner(`Loaded preset: ${preset.label}`);
    setSaveBanner(null);
  };

  const loadExistingSession = (sessionId: string) => {
    const found = sessions.find(s => s.id === sessionId);
    if (!found) return;
    const validPct = Math.round(
      (found.validGazeSeconds / Math.max(1, found.durationSeconds)) * 100
    );
    const next: ExperimentState = {
      label: `Registry Session · ${found.id} (${found.participantId})`,
      participantId: found.participantId,
      age: found.participantAge,
      gender: found.participantGender,
      validGazePct: Math.min(100, Math.max(10, validPct)),
      threshold: 0.41,
      features: {
        ...SAMPLE_PRESETS.control_sample.features,
        ...found.extractedFeatures,
      },
    };
    setBaseline(next);
    setExp(next);
    setUploadedRows([]);
    setUploadBanner(`Loaded recorded session ${found.id} into What-If Sandbox.`);
    setSaveBanner(null);
  };

  const handleUploadFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      const content = String(ev.target?.result ?? '');
      try {
        if (file.name.toLowerCase().endsWith('.json')) {
          const parsed = JSON.parse(content);
          // Supports either a full Turtle-Watch AssessmentSession JSON or a flat feature JSON
          if (parsed.extractedFeatures) {
            const validPct = Math.round(
              ((parsed.validGazeSeconds ?? 85) / Math.max(1, parsed.durationSeconds ?? 100)) * 100
            );
            const next: ExperimentState = {
              label: `Uploaded JSON · ${file.name}`,
              participantId: parsed.participantId || 'JSON-IMP-01',
              age: parsed.participantAge ?? 11,
              gender: parsed.participantGender ?? 'M',
              validGazePct: Math.min(100, Math.max(10, validPct)),
              threshold: 0.41,
              features: {
                ...SAMPLE_PRESETS.control_sample.features,
                ...parsed.extractedFeatures,
              },
            };
            setBaseline(next);
            setExp(next);
            setUploadedRows([]);
            setUploadBanner(`Loaded recorded session JSON "${file.name}" (${next.participantId}).`);
            onLogAction?.('EXPERIMENT_IMPORTED', `Imported JSON session ${file.name}`);
          } else {
            const next = rowToExperimentState(parsed, `Uploaded JSON · ${file.name}`);
            setBaseline(next);
            setExp(next);
            setUploadedRows([]);
            setUploadBanner(`Loaded feature JSON "${file.name}" into What-If Lab.`);
            onLogAction?.('EXPERIMENT_IMPORTED', `Imported feature JSON ${file.name}`);
          }
        } else {
          // CSV file (single or multi-row BALLADEER / Turtle-Watch export)
          const rows = parseCsvRows(content);
          if (rows.length === 0) {
            throw new Error('CSV file must have a header row and at least one data row.');
          }
          setUploadedRows(rows);
          setSelectedRowIdx(0);
          const next = rowToExperimentState(rows[0], `Uploaded CSV · ${file.name} (Row 1)`);
          setBaseline(next);
          setExp(next);
          setUploadBanner(
            `Imported ${rows.length} recorded ${rows.length === 1 ? 'subject' : 'subjects'} from "${file.name}".`
          );
          onLogAction?.('EXPERIMENT_IMPORTED', `Imported ${rows.length} rows from CSV ${file.name}`);
        }
        setSaveBanner(null);
      } catch (err: any) {
        setUploadBanner(`Upload error: ${err.message || 'Unrecognized file format'}`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleDownloadSampleCsv = () => {
    const csv = [
      'participantId,age,gender,valid_gaze_pct,et_row_sd,et_dwell_cv,et_dwell_sd_s,et_dwell_rate_change,et_trans_dist_mean,interruption_frequency_per_min,longest_gap_s,beh_accuracy_pct,beh_commissions,beh_omissions,beh_speed_sd_s,beh_rt_sd_ms,et_sl_focus_ratio',
      'BLD-CSV-001,10,M,76,1.72,1.35,0.54,-0.31,3.9,10.5,4.2,70,5,4,1.75,265,0.51',
      'BLD-CSV-002,13,F,92,3.40,0.60,0.25,0.03,7.1,2.5,1.2,93,1,1,0.62,118,0.85',
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'turtlewatch_sample_balladeer_features.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const updateFeature = <K extends keyof ExtractedFeatures>(key: K, val: number) => {
    setExp(prev => {
      let nextOverrides = prev.rawOverrides;
      const aliases = SLIDER_TO_RAW_ALIASES[key];
      if (nextOverrides && aliases && aliases.length > 0) {
        nextOverrides = { ...nextOverrides };
        for (const alias of aliases) {
          delete nextOverrides[alias];
        }
      }
      return {
        ...prev,
        features: {
          ...prev.features,
          [key]: val,
        },
        rawOverrides: nextOverrides,
      };
    });
    setSaveBanner(null);
  };

  // Compute live SQI (Equation 4.1) & RQ2 Fragmentation Risk
  const liveSqi: SignalQualityIndex = useMemo(() => {
    const cValid = Number((exp.validGazePct / 100).toFixed(2));
    const rLoss = Number((1 - cValid).toFixed(2));
    const sStability = Number(Math.max(0, 1 - exp.features.longest_gap_s / 60).toFixed(2));
    const score = Number(((1 / 3) * (1 - rLoss) + (1 / 3) * cValid + (1 / 3) * sStability).toFixed(2));
    const rating: SignalQualityIndex['rating'] =
      score >= 0.75 ? 'EXCELLENT' : score >= 0.5 ? 'ADEQUATE' : score >= 0.3 ? 'DEGRADED' : 'UNRELIABLE';
    const fragRate = exp.features.interruption_frequency_per_min;
    const fragmentationRisk: SignalQualityIndex['fragmentationRisk'] =
      fragRate >= 12 ? 'HIGH' : fragRate >= 6 ? 'MODERATE' : 'LOW';
    return {
      score,
      rLoss,
      cValid,
      sStability,
      rating,
      fragmentationRatePerMin: fragRate,
      fragmentationRisk,
    };
  }, [exp.validGazePct, exp.features.longest_gap_s, exp.features.interruption_frequency_per_min]);

  // Genuine Asynchronous Python FastAPI Inference (Fitted Colab Pipelines + TreeExplainer SHAP)
  useEffect(() => {
    const controller = new AbortController();
    setIsInferring(true);
    setInferenceError(null);

    const timer = window.setTimeout(async () => {
      try {
        const protocol =
          selectedModel === 'rf_combined' || selectedModel === 'xgb_behaviour'
            ? 'balladeer-battery'
            : 'video-testbed';
        const pred = await runInferenceAsync(exp.features, exp.age, selectedModel, protocol, {
          companionModelKey,
          rawOverrides: exp.rawOverrides,
          customThreshold: exp.threshold,
          topK: 8,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setLivePrediction(pred);
          setInferenceError(null);
          setIsInferring(false);
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || controller.signal.aborted) return;
        setLivePrediction(null);
        setInferenceError(
          err?.message ||
            'Python ML inference service is unavailable. No simulated prediction was substituted.'
        );
        setIsInferring(false);
      }
    }, 160);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [exp.features, exp.age, exp.threshold, exp.rawOverrides, selectedModel, companionModelKey, retryNonce]);

  const handleSaveToRegistry = async () => {
    if (!livePrediction) return;
    const durationSeconds = 120;
    const validGazeSeconds = Number(((exp.validGazePct / 100) * durationSeconds).toFixed(1));
    const newSession: AssessmentSession = {
      id: `EXP-${Date.now().toString(36).toUpperCase()}`,
      participantId: exp.participantId,
      participantAge: exp.age,
      participantGender: exp.gender,
      clinicalGroup: 'Unknown',
      status: 'COMPLETED',
      taskProtocol: 'balladeer-battery',
      videoId: 'experiment-import',
      videoTitle: `Imported / What-If Experiment (${exp.label})`,
      createdAt: new Date().toISOString(),
      durationSeconds,
      validGazeSeconds,
      totalGazeSamples: Math.round(validGazeSeconds * 30),
      interruptionCount: Math.round(exp.features.interruption_frequency_per_min * 2),
      longestGapSeconds: exp.features.longest_gap_s,
      sqi: liveSqi,
      extractedFeatures: exp.features,
      behavioralMetrics: {
        taskType: 'balladeer-battery',
        accuracyPct: exp.features.beh_accuracy_pct,
        commissions: exp.features.beh_commissions,
        omissions: exp.features.beh_omissions,
        speedSdSeconds: exp.features.beh_speed_sd_s,
        rtMeanMs: exp.features.beh_rt_mean_ms,
        rtSdMs: exp.features.beh_rt_sd_ms,
        focusRatio: exp.features.et_sl_focus_ratio,
      },
      modelInference: livePrediction,
      interruptions: [],
      createdByRole: 'researcher',
      notes: `Saved from Researcher Upload & What-If Experiment Lab (${selectedModel}, threshold ${exp.threshold.toFixed(2)}).`,
    };
    await api.saveSession(newSession);
    onLogAction?.(
      'EXPERIMENT_SAVED',
      `Saved What-If experiment ${newSession.id} (${newSession.participantId}) using ${selectedModel}`
    );
    onSessionSaved();
    setSaveBanner(`Saved as ${newSession.id} in the Session Registry!`);
  };

  return (
    <div className="space-y-6">
      {/* Explicit Experiment Mode Switcher: Raw-Sample Degradation vs Feature-Level Sensitivity */}
      <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="text-[11px] font-mono font-semibold text-[#3F7D35] dark:text-[#34D399]">
            EXPERIMENT MODE SELECTOR
          </div>
          <div className="text-xs text-[#53685B] dark:text-slate-400">
            Raw-sample removal runs genuine <code className="font-mono">feature_extraction.py</code> recomputation; feature-level sensitivity is kept separate below.
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5 p-1 bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl text-xs font-medium shrink-0">
          <button
            type="button"
            onClick={() => setLabMode('raw-degradation')}
            className={`px-3.5 py-2 rounded-lg transition-colors whitespace-nowrap ${
              labMode === 'raw-degradation'
                ? 'bg-[#1E3E29] dark:bg-[#3F7D35] text-white font-semibold'
                : 'text-[#53685B] dark:text-slate-400 hover:text-[#14241B] dark:hover:text-white'
            }`}
          >
            1. Raw-Sample Degradation Lab
          </button>
          <button
            type="button"
            onClick={() => setLabMode('feature-sensitivity')}
            className={`px-3.5 py-2 rounded-lg transition-colors whitespace-nowrap ${
              labMode === 'feature-sensitivity'
                ? 'bg-[#1E3E29] dark:bg-[#3F7D35] text-white font-semibold'
                : 'text-[#53685B] dark:text-slate-400 hover:text-[#14241B] dark:hover:text-white'
            }`}
          >
            2. Feature-Level Sensitivity &amp; Reference Demo
          </button>
        </div>
      </div>

      {labMode === 'raw-degradation' ? (
        <RawSampleDegradationLab onLogAction={onLogAction} />
      ) : (
        <>
          {/* Top Upload & Preset Strip */}
          <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-6 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#DCE5DE] dark:border-[#21382B] pb-4">
              <div>
                <div className="text-xs font-mono font-semibold text-[#3F7D35] dark:text-[#34D399]">
                  FEATURE-LEVEL SENSITIVITY ANALYSIS (SEPARATE MANUAL EXPERIMENT) &amp; RESEARCH DEMO MODE
                </div>
                <h2 className="text-lg font-bold text-[#1E3E29] dark:text-white mt-0.5">
                  Authorized Reference Demo, Feature Upload &amp; Manual Sensitivity Sandbox
                </h2>
                <p className="text-sm text-[#53685B] dark:text-slate-400 mt-0.5">
                  Load privacy-safe authorized BALLADEER reference profiles (complete 70-feature vectors), upload CSV/JSON feature tables, or adjust extracted features directly to inspect deployed model sensitivity and TreeExplainer SHAP.
                </p>
              </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <label className="cursor-pointer inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#1E3E29] hover:bg-[#152E1E] dark:bg-[#3F7D35] dark:hover:bg-[#5A9E47] rounded-xl transition-colors">
              <UploadCloud className="w-4 h-4" />
              <span>Upload CSV / JSON</span>
              <input
                type="file"
                accept=".csv,.json"
                onChange={handleUploadFile}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={handleDownloadSampleCsv}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 text-sm font-semibold text-[#1E3E29] dark:text-slate-200 bg-[#F6F8F6] dark:bg-[#0A120E] hover:bg-[#EDF6EB] dark:hover:bg-[#172A20] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl transition-colors"
            >
              <Download className="w-4 h-4 text-[#3F7D35] dark:text-[#34D399]" />
              <span>Sample CSV</span>
            </button>
          </div>
        </div>

        {/* Authorized Research Demonstration Mode (Complete 70-Feature Reference Profiles) */}
        {refProfiles.length > 0 && (
          <div className="p-3.5 rounded-xl bg-[#EDF6EB] dark:bg-[#13261A] border border-[#C8DEC5] dark:border-[#21382B] flex flex-wrap items-center justify-between gap-2.5">
            <div className="text-xs">
              <span className="font-mono font-bold text-[#1E3E29] dark:text-[#A7F3D0]">
                RESEARCH DEMONSTRATION MODE (AUTHORIZED 70-FEATURE REFERENCE PROFILES):
              </span>{' '}
              <span className="text-[#53685B] dark:text-slate-300">
                Complete cohort-median inputs (zero real participant records) compatible with all fitted pipelines.
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {refProfiles.map(prof => (
                <button
                  key={prof.id}
                  type="button"
                  onClick={() => loadAuthorizedReference(prof)}
                  className="px-3 py-1.5 text-xs font-mono font-semibold rounded-lg bg-white dark:bg-[#101D16] hover:bg-[#1E3E29] hover:text-white dark:hover:bg-[#3F7D35] text-[#1E3E29] dark:text-[#A7F3D0] border border-[#3F7D35]/40 transition-colors"
                >
                  {prof.title.replace('Authorized Reference Profile · ', '')}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Quick Preset & Recorded Session Loaders */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          <div className="lg:col-span-8 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-[#53685B] dark:text-slate-400 mr-1">
              Sensitivity Presets:
            </span>
            {Object.entries(SAMPLE_PRESETS).map(([key, preset]) => (
              <button
                key={key}
                type="button"
                onClick={() => loadPreset(key)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                  exp.label === preset.label
                    ? 'bg-[#EDF6EB] dark:bg-[#152E1E] border-[#3F7D35] dark:border-[#34D399] text-[#1E3E29] dark:text-[#A7F3D0]'
                    : 'bg-[#F6F8F6] dark:bg-[#0A120E] border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-300 hover:text-[#14241B] dark:hover:text-white'
                }`}
              >
                {key === 'adhd_sample'
                  ? 'ADHD-Pattern (Age 10)'
                  : key === 'control_sample'
                    ? 'Typical Control (Age 13)'
                    : 'RQ2 High Fragmentation (Age 9)'}
              </button>
            ))}
          </div>

          <div className="lg:col-span-4 flex items-center gap-2">
            <Database className="w-4 h-4 text-[#3F7D35] dark:text-[#34D399] shrink-0" />
            <select
              value=""
              onChange={e => loadExistingSession(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl text-[#14241B] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#3F7D35]/40"
            >
              <option value="" disabled>
                Load from Session Registry ({sessions.length})...
              </option>
              {sessions.map(s => (
                <option key={s.id} value={s.id}>
                  {s.id} · {s.participantId} (Age {s.participantAge}, SQI {s.sqi.score})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Multi-Row CSV Row Switcher */}
        {uploadedRows.length > 1 && (
          <div className="flex flex-wrap items-center gap-3 p-3 rounded-xl bg-[#EDF6EB] dark:bg-[#152E1E] border border-[#3F7D35]/40 text-xs">
            <FileSpreadsheet className="w-4 h-4 text-[#3F7D35] dark:text-[#34D399]" />
            <span className="font-semibold text-[#1E3E29] dark:text-[#A7F3D0]">
              CSV Subject Selector ({uploadedRows.length} rows loaded):
            </span>
            <select
              value={selectedRowIdx}
              onChange={e => {
                const idx = Number(e.target.value);
                setSelectedRowIdx(idx);
                const next = rowToExperimentState(
                  uploadedRows[idx],
                  `Uploaded CSV · Row ${idx + 1}`
                );
                setBaseline(next);
                setExp(next);
              }}
              className="px-3 py-1.5 rounded-lg bg-white dark:bg-[#101D16] border border-[#DCE5DE] dark:border-[#21382B] text-[#14241B] dark:text-white font-mono"
            >
              {uploadedRows.map((row, idx) => (
                <option key={idx} value={idx}>
                  Row {idx + 1}: {row.participantId || row.subject_id || `Subject ${idx + 1}`}
                </option>
              ))}
            </select>
          </div>
        )}

        {uploadBanner && (
          <div className="flex items-center gap-2 text-xs font-mono text-[#1E3E29] dark:text-[#A7F3D0] bg-[#F6F8F6] dark:bg-[#0A120E] px-3.5 py-2.5 rounded-xl border border-[#DCE5DE] dark:border-[#21382B]">
            <Sparkles className="w-4 h-4 text-[#3F7D35] dark:text-[#34D399] shrink-0" />
            <span>{uploadBanner}</span>
          </div>
        )}
      </div>

      {/* Main 12-Column Interactive What-If Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT 7 COLUMNS: Interactive Feature, Age & SQI Sliders */}
        <div className="lg:col-span-7 bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE5DE] dark:border-[#21382B] pb-3">
            <div className="flex items-center gap-2.5">
              <Sliders className="w-5 h-5 text-[#3F7D35] dark:text-[#34D399]" />
              <div>
                <h3 className="text-base font-bold text-[#1E3E29] dark:text-white">
                  What-If Feature &amp; Signal Quality Controls
                </h3>
                <div className="text-xs font-mono text-[#53685B] dark:text-slate-400">
                  Active Subject: {exp.participantId} · {exp.label}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setExp(baseline);
                setSaveBanner(null);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#53685B] dark:text-slate-300 hover:text-[#1E3E29] dark:hover:text-white bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-lg transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Values</span>
            </button>
          </div>

          {/* Active Fitted Pipeline Selector + ML Service Connection Status */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-[#EDF6EB] dark:bg-[#13261A] border border-[#C8DEC5] dark:border-[#21382B]">
            <div className="flex items-center gap-2 text-xs">
              <Cpu className="w-4 h-4 text-[#3F7D35] dark:text-[#34D399] shrink-0" />
              <span className="font-semibold text-[#1E3E29] dark:text-[#A7F3D0]">
                Fitted Colab Pipeline:
              </span>
              <select
                value={selectedModel}
                onChange={e => handleSelectModel(e.target.value as MLModelKey)}
                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#101D16] border border-[#DCE5DE] dark:border-[#21382B] text-xs font-mono text-[#14241B] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#3F7D35]/40"
              >
                <optgroup label="Primary Screening Models">
                  <option value="rf_combined">{MODEL_DISPLAY_NAMES.rf_combined}</option>
                  <option value="xgb_behaviour">{MODEL_DISPLAY_NAMES.xgb_behaviour}</option>
                </optgroup>
                <optgroup label="Research Comparison Models">
                  <option value="rf_gaze">{MODEL_DISPLAY_NAMES.rf_gaze}</option>
                  <option value="rf_gaze_int">{MODEL_DISPLAY_NAMES.rf_gaze_int}</option>
                  <option value="xgb_gaze">{MODEL_DISPLAY_NAMES.xgb_gaze}</option>
                  <option value="xgb_gaze_int">{MODEL_DISPLAY_NAMES.xgb_gaze_int}</option>
                  <option value="svm_gaze">{MODEL_DISPLAY_NAMES.svm_gaze}</option>
                  <option value="lr_gaze">{MODEL_DISPLAY_NAMES.lr_gaze}</option>
                </optgroup>
              </select>
            </div>

            <div className="text-[11px] font-mono text-[#53685B] dark:text-slate-300 flex items-center gap-2">
              {mlHealth?.ready_for_inference ? (
                <span className="text-[#3F7D35] dark:text-[#34D399] font-semibold">
                  Python ML Ready ({mlHealth.loaded_models_count ?? 8}/8)
                </span>
              ) : (
                <span className="text-amber-700 dark:text-amber-400 font-semibold">
                  ML Service Offline
                </span>
              )}
              {exp.rawOverrides && (
                <span className="text-[#1E3E29] dark:text-[#A7F3D0]">
                  · {Object.keys(exp.rawOverrides).length} exact CSV cols
                </span>
              )}
            </div>
          </div>

          {/* Group 1: Age Residualization & Decision Threshold */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B]">
            <div>
              <div className="flex justify-between text-sm mb-1.5">
                <span className="font-semibold text-[#14241B] dark:text-white">
                  Chronological Age (Eq. 4.2)
                </span>
                <span className="font-mono font-bold text-[#3F7D35] dark:text-[#34D399] tabular-nums">
                  {exp.age} yrs
                </span>
              </div>
              <input
                type="range"
                min="6"
                max="18"
                step="1"
                value={exp.age}
                onChange={e => setExp(prev => ({ ...prev, age: Number(e.target.value) }))}
                className="w-full accent-[#3F7D35] dark:accent-[#34D399] cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-sm mb-1.5">
                <span className="font-semibold text-[#14241B] dark:text-white">
                  {activeModelMeta?.score_type === 'decision_function'
                    ? 'SVM Decision Threshold'
                    : 'Screening Cutoff Threshold'}
                </span>
                <span className="font-mono font-bold text-[#1E3E29] dark:text-[#A7F3D0] tabular-nums">
                  {exp.threshold.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={activeModelMeta?.score_type === 'decision_function' ? '-2.0' : '0.10'}
                max={activeModelMeta?.score_type === 'decision_function' ? '2.0' : '0.90'}
                step="0.01"
                value={exp.threshold}
                onChange={e => setExp(prev => ({ ...prev, threshold: Number(e.target.value) }))}
                className="w-full accent-[#1E3E29] dark:accent-[#34D399] cursor-pointer"
              />
            </div>
          </div>

          {/* Group 2: Oculomotor Gaze Features (Robots + Slackline) */}
          <div className="space-y-3.5">
            <h4 className="text-xs font-mono font-bold uppercase tracking-wide text-[#3F7D35] dark:text-[#34D399]">
              Oculomotor Gaze Features (et_* &amp; et_sl_*)
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium text-[#14241B] dark:text-slate-200">
                    et_row_sd (Grid Row Spread)
                  </span>
                  <span className="font-mono font-bold tabular-nums">{exp.features.et_row_sd.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min="0.8"
                  max="4.5"
                  step="0.05"
                  value={exp.features.et_row_sd}
                  onChange={e => updateFeature('et_row_sd', Number(e.target.value))}
                  className="w-full accent-[#3F7D35] dark:accent-[#34D399] cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium text-[#14241B] dark:text-slate-200">
                    et_dwell_cv (Dwell Variability)
                  </span>
                  <span className="font-mono font-bold tabular-nums">{exp.features.et_dwell_cv.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min="0.3"
                  max="2.0"
                  step="0.02"
                  value={exp.features.et_dwell_cv}
                  onChange={e => updateFeature('et_dwell_cv', Number(e.target.value))}
                  className="w-full accent-[#3F7D35] dark:accent-[#34D399] cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium text-[#14241B] dark:text-slate-200">
                    et_dwell_rate_change (Scan Decay)
                  </span>
                  <span className="font-mono font-bold tabular-nums">
                    {exp.features.et_dwell_rate_change.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min="-0.6"
                  max="0.3"
                  step="0.02"
                  value={exp.features.et_dwell_rate_change}
                  onChange={e => updateFeature('et_dwell_rate_change', Number(e.target.value))}
                  className="w-full accent-[#3F7D35] dark:accent-[#34D399] cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium text-[#14241B] dark:text-slate-200">
                    et_sl_focus_ratio (Flag ROI Focus)
                  </span>
                  <span className="font-mono font-bold tabular-nums">
                    {Math.round((exp.features.et_sl_focus_ratio ?? 0.7) * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min="0.2"
                  max="1.0"
                  step="0.02"
                  value={exp.features.et_sl_focus_ratio ?? 0.7}
                  onChange={e => updateFeature('et_sl_focus_ratio', Number(e.target.value))}
                  className="w-full accent-[#3F7D35] dark:accent-[#34D399] cursor-pointer"
                />
              </div>
            </div>
          </div>

          {/* Group 3: Behavioral Task Features (beh_rb_* & beh_sl_*) */}
          <div className="space-y-3.5 pt-2 border-t border-[#DCE5DE] dark:border-[#21382B]">
            <h4 className="text-xs font-mono font-bold uppercase tracking-wide text-[#1E3E29] dark:text-[#A7F3D0]">
              Behavioral Performance (beh_rb_* &amp; beh_sl_*)
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium text-[#14241B] dark:text-slate-200">
                    beh_commissions (False Alarms)
                  </span>
                  <span className="font-mono font-bold tabular-nums">
                    {exp.features.beh_commissions ?? 0}
                  </span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="12"
                  step="1"
                  value={exp.features.beh_commissions ?? 0}
                  onChange={e => updateFeature('beh_commissions', Number(e.target.value))}
                  className="w-full accent-[#1E3E29] dark:accent-[#2EB872] cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium text-[#14241B] dark:text-slate-200">
                    beh_accuracy_pct (Task Accuracy)
                  </span>
                  <span className="font-mono font-bold tabular-nums">
                    {exp.features.beh_accuracy_pct ?? 85}%
                  </span>
                </div>
                <input
                  type="range"
                  min="40"
                  max="100"
                  step="1"
                  value={exp.features.beh_accuracy_pct ?? 85}
                  onChange={e => updateFeature('beh_accuracy_pct', Number(e.target.value))}
                  className="w-full accent-[#1E3E29] dark:accent-[#2EB872] cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium text-[#14241B] dark:text-slate-200">
                    beh_rb_speed_sd (Pacing SD)
                  </span>
                  <span className="font-mono font-bold tabular-nums">
                    {(exp.features.beh_speed_sd_s ?? 0.9).toFixed(2)}s
                  </span>
                </div>
                <input
                  type="range"
                  min="0.2"
                  max="2.5"
                  step="0.05"
                  value={exp.features.beh_speed_sd_s ?? 0.9}
                  onChange={e => updateFeature('beh_speed_sd_s', Number(e.target.value))}
                  className="w-full accent-[#1E3E29] dark:accent-[#2EB872] cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium text-[#14241B] dark:text-slate-200">
                    beh_sl_rt_sd (Reaction Time SD)
                  </span>
                  <span className="font-mono font-bold tabular-nums">
                    {exp.features.beh_rt_sd_ms ?? 160}ms
                  </span>
                </div>
                <input
                  type="range"
                  min="60"
                  max="380"
                  step="5"
                  value={exp.features.beh_rt_sd_ms ?? 160}
                  onChange={e => updateFeature('beh_rt_sd_ms', Number(e.target.value))}
                  className="w-full accent-[#1E3E29] dark:accent-[#2EB872] cursor-pointer"
                />
              </div>
            </div>
          </div>

          {/* Group 4: Signal Quality & RQ2 Gaze Fragmentation */}
          <div className="space-y-3.5 pt-2 border-t border-[#DCE5DE] dark:border-[#21382B]">
            <h4 className="text-xs font-mono font-bold uppercase tracking-wide text-amber-700 dark:text-amber-400">
              Signal Quality &amp; RQ2 Fragmentation Controls
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium">Valid Gaze %</span>
                  <span className="font-mono font-bold tabular-nums">{exp.validGazePct}%</span>
                </div>
                <input
                  type="range"
                  min="20"
                  max="100"
                  step="2"
                  value={exp.validGazePct}
                  onChange={e => setExp(prev => ({ ...prev, validGazePct: Number(e.target.value) }))}
                  className="w-full accent-amber-600 cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium">Gaps / min</span>
                  <span className="font-mono font-bold tabular-nums">
                    {exp.features.interruption_frequency_per_min.toFixed(1)}
                  </span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="25"
                  step="0.5"
                  value={exp.features.interruption_frequency_per_min}
                  onChange={e =>
                    updateFeature('interruption_frequency_per_min', Number(e.target.value))
                  }
                  className="w-full accent-amber-600 cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium">Max Gap (s)</span>
                  <span className="font-mono font-bold tabular-nums">
                    {exp.features.longest_gap_s.toFixed(1)}s
                  </span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="25"
                  step="0.5"
                  value={exp.features.longest_gap_s}
                  onChange={e => updateFeature('longest_gap_s', Number(e.target.value))}
                  className="w-full accent-amber-600 cursor-pointer"
                />
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT 5 COLUMNS: Live Dual-Model Predictions, SQI & SHAP Breakdown */}
        <div className="lg:col-span-5 space-y-5">
          {/* Live SQI & RQ2 Card */}
          <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-5 grid grid-cols-2 gap-4">
            <div>
              <div className="text-xs font-mono text-[#53685B] dark:text-slate-400">
                LIVE SQI (EQ. 4.1)
              </div>
              <div className="text-3xl font-mono font-bold text-[#1E3E29] dark:text-white mt-1 tabular-nums">
                {liveSqi.score}
              </div>
              <div
                className={`text-xs font-mono font-semibold mt-0.5 ${
                  liveSqi.rating === 'EXCELLENT'
                    ? 'text-[#3F7D35] dark:text-[#34D399]'
                    : liveSqi.rating === 'ADEQUATE'
                      ? 'text-[#1E3E29] dark:text-[#2EB872]'
                      : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {liveSqi.rating}
              </div>
            </div>

            <div>
              <div className="text-xs font-mono text-[#53685B] dark:text-slate-400">
                RQ2 FRAGMENTATION
              </div>
              <div className="text-3xl font-mono font-bold text-[#1E3E29] dark:text-white mt-1 tabular-nums">
                {liveSqi.fragmentationRatePerMin}
                <span className="text-xs font-normal text-[#53685B] ml-1">/min</span>
              </div>
              <div
                className={`text-xs font-mono font-semibold mt-0.5 ${
                  liveSqi.fragmentationRisk === 'HIGH'
                    ? 'text-rose-600 dark:text-rose-400'
                    : liveSqi.fragmentationRisk === 'MODERATE'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-[#3F7D35] dark:text-[#34D399]'
                }`}
              >
                {liveSqi.fragmentationRisk} SPLIT-DWELL RISK
              </div>
            </div>
          </div>

          {/* Explicit Unavailability Banner (Never Fabricates Predictions) */}
          {inferenceError && (
            <div className="bg-amber-50 dark:bg-amber-950/30 rounded-2xl border-2 border-amber-300 dark:border-amber-800 p-5 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-xs font-mono font-bold uppercase text-amber-900 dark:text-amber-200">
                    Python ML Inference Unavailable
                  </div>
                  <p className="text-xs text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                    {inferenceError}
                  </p>
                  <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
                    Simulated fallback scoring is disabled so only verified fitted Colab pipelines produce clinical outputs.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRetryNonce(n => n + 1)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-950 dark:text-amber-100 bg-white dark:bg-[#101D16] hover:bg-amber-100 dark:hover:bg-amber-900/40 border border-amber-300 dark:border-amber-700 rounded-lg transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry ML Inference</span>
              </button>
            </div>
          )}

          {/* Initial Loading State */}
          {!livePrediction && !inferenceError && (
            <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-6 flex items-center justify-center gap-2.5 text-xs font-mono text-[#53685B] dark:text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-[#3F7D35] dark:text-[#34D399]" />
              <span>Running fitted Colab pipeline &amp; SHAP TreeExplainer...</span>
            </div>
          )}

          {/* Model A: Selected Fitted Pipeline */}
          {livePrediction && (
            <div className="bg-white dark:bg-[#101D16] rounded-2xl border-2 border-[#3F7D35] dark:border-[#34D399] p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-xs font-mono font-semibold text-[#3F7D35] dark:text-[#34D399]">
                    <span>MODEL A · {livePrediction.modelUsed.toUpperCase()}</span>
                    {isInferring && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  </div>
                  <div
                    className={`text-xl font-bold font-mono mt-1 ${
                      livePrediction.predictedClass === 'ADHD'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-[#3F7D35] dark:text-[#34D399]'
                    }`}
                  >
                    {livePrediction.predictedClass === 'ADHD'
                      ? 'ADHD-Related Pattern'
                      : 'Typical / Control'}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="text-2xl font-bold text-[#14241B] dark:text-white">
                    {livePrediction.scoreType === 'decision_function'
                      ? (livePrediction.score ?? 0).toFixed(3)
                      : `${(livePrediction.probabilityADHD * 100).toFixed(1)}%`}
                  </div>
                  <div className="text-[11px] text-[#53685B] dark:text-slate-400">
                    {livePrediction.scoreType === 'decision_function'
                      ? `decision cutoff ${exp.threshold.toFixed(2)}`
                      : `cutoff ${Math.round(exp.threshold * 100)}%`}
                  </div>
                </div>
              </div>

              {/* Probability / Score Bar */}
              {livePrediction.scoreType !== 'decision_function' && (
                <div className="relative h-2.5 bg-[#DCE5DE] dark:bg-[#21382B] rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-200 ${
                      livePrediction.predictedClass === 'ADHD'
                        ? 'bg-amber-500'
                        : 'bg-[#3F7D35] dark:bg-[#34D399]'
                    }`}
                    style={{ width: `${Math.round(livePrediction.probabilityADHD * 100)}%` }}
                  />
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-[#14241B] dark:bg-white"
                    style={{ left: `${Math.min(100, Math.max(0, Math.round(exp.threshold * 100)))}%` }}
                    title={`Decision Threshold ${exp.threshold.toFixed(2)}`}
                  />
                </div>
              )}

              {/* Preprocessing Transparency */}
              {(livePrediction.missingFeaturesImputedCount ?? 0) > 0 && (
                <div className="text-[11px] font-mono text-[#53685B] dark:text-slate-400 bg-[#F6F8F6] dark:bg-[#0A120E] px-2.5 py-1.5 rounded-lg border border-[#DCE5DE] dark:border-[#21382B]">
                  Fitted SimpleImputer filled {livePrediction.missingFeaturesImputedCount} unmeasured BALLADEER column(s); age² auto-computed for AgeAdjust.
                </div>
              )}

              {/* Live SHAP Top Contributions */}
              <div className="space-y-2 pt-2 border-t border-[#DCE5DE] dark:border-[#21382B]">
                <div className="flex items-center justify-between text-[11px] font-mono text-[#53685B] dark:text-slate-400">
                  <span>
                    {livePrediction.explainerType === 'linear_log_odds'
                      ? 'EXACT LINEAR LOG-ODDS CONTRIBUTIONS'
                      : livePrediction.explainerType
                        ? `GENUINE SHAP (${livePrediction.shapOutputScale || 'model'} scale)`
                        : 'EXPLANATION DETAILS'}
                  </span>
                  {livePrediction.shapBaseValue !== undefined && (
                    <span>base {livePrediction.shapBaseValue.toFixed(3)}</span>
                  )}
                </div>

                {livePrediction.shapTopContributions.length > 0 ? (
                  livePrediction.shapTopContributions.slice(0, 5).map((c, idx) => (
                    <div key={idx} className="flex items-center justify-between text-xs gap-2">
                      <span className="text-[#14241B] dark:text-slate-200 truncate font-mono">
                        {c.feature}
                      </span>
                      <span
                        className={`font-mono font-semibold shrink-0 inline-flex items-center gap-1 tabular-nums ${
                          c.direction === 'ADHD'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-[#3F7D35] dark:text-[#34D399]'
                        }`}
                      >
                        {c.direction === 'ADHD' ? (
                          <TrendingUp className="w-3.5 h-3.5" />
                        ) : (
                          <TrendingDown className="w-3.5 h-3.5" />
                        )}
                        {c.impact >= 0 ? `+${c.impact.toFixed(3)}` : c.impact.toFixed(3)}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-[#53685B] dark:text-slate-400 leading-relaxed">
                    {livePrediction.explanationNote ||
                      'TreeExplainer SHAP is not applicable to this kernel model.'}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Model B: Companion Comparison Pipeline */}
          {livePrediction?.secondaryModel && (
            <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-mono font-semibold text-[#1E3E29] dark:text-[#2EB872]">
                    MODEL B · {livePrediction.secondaryModel.modelName.toUpperCase()}
                  </div>
                  <div
                    className={`text-lg font-bold font-mono mt-1 ${
                      livePrediction.secondaryModel.predictedClass === 'ADHD'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-[#3F7D35] dark:text-[#34D399]'
                    }`}
                  >
                    {livePrediction.secondaryModel.predictedClass === 'ADHD'
                      ? 'ADHD-Related Pattern'
                      : 'Typical / Control'}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="text-xl font-bold text-[#14241B] dark:text-white">
                    {(livePrediction.secondaryModel.probabilityADHD * 100).toFixed(1)}%
                  </div>
                  <div className="text-[11px] text-[#53685B] dark:text-slate-400">
                    {livePrediction.secondaryModel.modelKey === 'xgb_behaviour'
                      ? 'immune to gaze loss'
                      : `scale: ${livePrediction.secondaryModel.shapOutputScale || 'model'}`}
                  </div>
                </div>
              </div>

              {livePrediction.predictedClass !== livePrediction.secondaryModel.predictedClass && (
                <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 text-xs text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <span>
                    <strong>Model Divergence Detected:</strong> Model A ({livePrediction.modelKey}) disagrees with {livePrediction.secondaryModel.modelKey}—check SQI ({liveSqi.score}) and fragmentation before interpreting.
                  </span>
                </div>
              )}

              <div className="space-y-1.5 pt-2 border-t border-[#DCE5DE] dark:border-[#21382B]">
                <div className="flex items-center justify-between text-[11px] font-mono text-[#53685B] dark:text-slate-400">
                  <span>
                    SHAP ({livePrediction.secondaryModel.shapOutputScale || 'log_odds'} scale)
                  </span>
                  {livePrediction.secondaryModel.shapBaseValue !== undefined && (
                    <span>base {livePrediction.secondaryModel.shapBaseValue.toFixed(3)}</span>
                  )}
                </div>
                {livePrediction.secondaryModel.shapTopContributions.slice(0, 4).map((c, idx) => (
                  <div key={idx} className="flex items-center justify-between text-xs gap-2">
                    <span className="text-[#14241B] dark:text-slate-200 truncate font-mono">
                      {c.feature}
                    </span>
                    <span
                      className={`font-mono font-semibold shrink-0 tabular-nums ${
                        c.direction === 'ADHD'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-[#3F7D35] dark:text-[#34D399]'
                      }`}
                    >
                      {c.impact >= 0 ? `+${c.impact.toFixed(3)}` : c.impact.toFixed(3)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Save Experiment Record to Session Registry */}
          <button
            type="button"
            onClick={handleSaveToRegistry}
            disabled={!livePrediction || isInferring}
            className="w-full flex items-center justify-center gap-2 py-3.5 px-5 text-sm font-bold text-white bg-[#3F7D35] hover:bg-[#295723] disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-colors"
          >
            <Save className="w-4 h-4" />
            <span>
              {livePrediction
                ? 'Save Experiment Record to Session Registry'
                : 'ML Service Required to Save Scored Experiment'}
            </span>
          </button>

          {saveBanner && (
            <div className="flex items-center gap-2 text-xs font-semibold text-[#3F7D35] dark:text-[#34D399] bg-[#EDF6EB] dark:bg-[#152E1E] px-4 py-2.5 rounded-xl border border-[#3F7D35]/40">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{saveBanner}</span>
            </div>
          )}
        </div>
      </div>
        </>
      )}
    </div>
  );
};
