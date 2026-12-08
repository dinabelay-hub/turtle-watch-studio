import React, { useEffect, useMemo, useState } from 'react';
import { MLModelKey } from '../types';
import {
  fetchDemoRecordings,
  RawSampleDegradationModelSummary,
  RawSampleDegradationResponse,
  runRawSampleDegradationAsync,
  SyntheticGazeRecordingMeta,
} from '../services/mlModel';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  FlaskConical,
  Loader2,
  Play,
  RefreshCw,
  Shuffle,
  Sliders,
  TrendingDown,
  TrendingUp,
  UploadCloud,
  Layers,
} from 'lucide-react';

interface RawSampleDegradationLabProps {
  onLogAction?: (action: string, detail: string) => void;
}

interface ParsedRawGazeSample {
  t: number;
  col?: number;
  row?: number;
  x?: number;
  y?: number;
  valid?: boolean;
}

const COMPARE_MODELS: MLModelKey[] = ['rf_gaze', 'rf_gaze_int', 'xgb_gaze', 'xgb_gaze_int'];

function parseRawGazeCsv(text: string): {
  samples: ParsedRawGazeSample[];
  timestampUnit: 'seconds' | 'milliseconds';
} {
  const lines = text
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
  if (lines.length < 10) {
    throw new Error('Raw gaze CSV must contain a header row and at least 10 gaze samples.');
  }
  const delimiter = lines[0].includes('\t') ? '\t' : ',';
  const headers = lines[0].split(delimiter).map(h => h.trim().replace(/^"|"$/g, ''));
  const findCol = (candidates: string[]) =>
    headers.findIndex(h => candidates.includes(h.toLowerCase()));

  const tIdx = findCol(['t', 'timechecked', 'time', 'timestamp', 'timestamp_s', 'timestamp_ms', 'time_s', 'time_ms']);
  const colIdx = findCol(['col', 'looked_col', 'roicol', 'roi_col']);
  const rowIdx = findCol(['row', 'looked_row', 'roirow', 'roi_row']);
  const xIdx = findCol(['x', 'gazex', 'fpogx', 'norm_x']);
  const yIdx = findCol(['y', 'gazey', 'fpogy', 'norm_y']);
  const validIdx = findCol(['valid', 'is_valid', 'fpogv']);

  if (tIdx === -1) {
    throw new Error('CSV must include a timestamp column (e.g. t, timeChecked, timestamp).');
  }
  if ((colIdx === -1 || rowIdx === -1) && (xIdx === -1 || yIdx === -1)) {
    throw new Error('CSV must include either (col, row) / (looked_col, looked_row) or normalized (x, y) columns.');
  }

  const samples: ParsedRawGazeSample[] = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(delimiter).map(p => p.trim().replace(/^"|"$/g, ''));
    const t = Number(parts[tIdx]);
    if (!Number.isFinite(t)) continue;

    let valid = true;
    if (validIdx !== -1) {
      const vRaw = (parts[validIdx] ?? '').toLowerCase();
      valid = !(vRaw === '0' || vRaw === 'false' || vRaw === 'no');
    }

    const pt: ParsedRawGazeSample = { t, valid };
    if (colIdx !== -1 && rowIdx !== -1) {
      const c = Number(parts[colIdx]);
      const r = Number(parts[rowIdx]);
      if (Number.isFinite(c) && Number.isFinite(r)) {
        pt.col = c;
        pt.row = r;
      } else {
        pt.valid = false;
      }
    } else {
      const x = Number(parts[xIdx]);
      const y = Number(parts[yIdx]);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        pt.x = x;
        pt.y = y;
      } else {
        pt.valid = false;
      }
    }
    samples.push(pt);
  }

  if (samples.length < 10) {
    throw new Error('Parsed fewer than 10 valid numeric rows from the uploaded gaze CSV.');
  }

  // Heuristic: if header explicitly says ms or median step > 1.5, treat as milliseconds
  const tHeader = headers[tIdx].toLowerCase();
  const span = samples[samples.length - 1].t - samples[0].t;
  const timestampUnit: 'seconds' | 'milliseconds' =
    tHeader.includes('ms') || span > 2000 ? 'milliseconds' : 'seconds';

  return { samples, timestampUnit };
}

export const RawSampleDegradationLab: React.FC<RawSampleDegradationLabProps> = ({
  onLogAction,
}) => {
  const [recordings, setRecordings] = useState<SyntheticGazeRecordingMeta[]>([]);
  const [selectedRecordingId, setSelectedRecordingId] = useState<string>('synth_balladeer_steady_12y');
  const [customUpload, setCustomUpload] = useState<{
    filename: string;
    samples: ParsedRawGazeSample[];
    timestampUnit: 'seconds' | 'milliseconds';
  } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [lossKind, setLossKind] = useState<'random' | 'segment'>('random');
  const [lossPct, setLossPct] = useState<number>(30);
  const [seed, setSeed] = useState<number>(42);
  const [age, setAge] = useState<number>(12);
  const [featureGroupFilter, setFeatureGroupFilter] = useState<'all' | 'gaze' | 'interruption'>('all');

  const [result, setResult] = useState<RawSampleDegradationResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [runNonce, setRunNonce] = useState<number>(0);

  // Load authorized synthetic 60 Hz BALLADEER recordings
  useEffect(() => {
    const controller = new AbortController();
    fetchDemoRecordings(controller.signal)
      .then(res => {
        if (controller.signal.aborted) return;
        setRecordings(res.synthetic_gaze_recordings || []);
        if (res.synthetic_gaze_recordings && res.synthetic_gaze_recordings.length > 0) {
          const initial = res.synthetic_gaze_recordings[0];
          setSelectedRecordingId(initial.id);
          setAge(initial.age);
        }
      })
      .catch(err => {
        if (err?.name === 'AbortError' || controller.signal.aborted) return;
        setError(err?.message || 'Failed to load synthetic BALLADEER recordings from ML service.');
      });
    return () => controller.abort();
  }, []);

  // Execute genuine raw-sample removal + feature recomputation + 4-model SHAP evaluation
  useEffect(() => {
    if (!customUpload && !selectedRecordingId) return;
    const controller = new AbortController();
    setIsLoading(true);
    setError(null);

    const timer = window.setTimeout(async () => {
      try {
        const res = await runRawSampleDegradationAsync(
          {
            age,
            loss_kind: lossKind,
            loss_pct: lossPct,
            seed,
            seg_s: 2.0,
            recording_id: customUpload ? undefined : selectedRecordingId,
            raw_samples: customUpload ? customUpload.samples : undefined,
            timestamp_unit: customUpload ? customUpload.timestampUnit : 'seconds',
            models: COMPARE_MODELS,
            top_k: 8,
          },
          controller.signal
        );
        if (!controller.signal.aborted) {
          setResult(res);
          setError(null);
          setIsLoading(false);
          onLogAction?.(
            'RAW_DEGRADATION_EXECUTED',
            `${lossKind} ${lossPct}% (seed ${seed}) on ${customUpload ? customUpload.filename : selectedRecordingId}`
          );
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || controller.signal.aborted) return;
        setError(
          err?.message ||
            'Raw-sample degradation service unavailable. No fabricated outputs were substituted.'
        );
        setIsLoading(false);
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [selectedRecordingId, customUpload, lossKind, lossPct, seed, age, runNonce]);

  const handleUploadRawCsv = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const parsed = parseRawGazeCsv(String(ev.target?.result ?? ''));
        setCustomUpload({
          filename: file.name,
          samples: parsed.samples,
          timestampUnit: parsed.timestampUnit,
        });
      } catch (err: any) {
        setUploadError(err?.message || 'Failed to parse raw gaze CSV.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const filteredFeatureDeltas = useMemo(() => {
    if (!result) return [];
    const list = result.feature_deltas.filter(f =>
      featureGroupFilter === 'all' ? true : f.group === featureGroupFilter
    );
    return [...list].sort((a, b) => {
      const aPct = Math.abs(a.pct_change ?? 0);
      const bPct = Math.abs(b.pct_change ?? 0);
      if (bPct !== aPct) return bPct - aPct;
      return Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0);
    });
  }, [result, featureGroupFilter]);

  const modelSummaries = useMemo(() => {
    if (!result) return [] as RawSampleDegradationModelSummary[];
    return COMPARE_MODELS.map(k => result.models[k]).filter(Boolean);
  }, [result]);

  return (
    <div className="space-y-6">
      {/* Header & Scientific Evidence Provenance */}
      <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-[#DCE5DE] dark:border-[#21382B] pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono font-semibold text-[#3F7D35] dark:text-[#34D399]">
              <FlaskConical className="w-4 h-4" />
              <span>NEWLY EXECUTED DEGRADATION EXPERIMENT · GENUINE RAW-SAMPLE REMOVAL</span>
            </div>
            <h2 className="text-lg font-bold text-[#1E3E29] dark:text-white">
              BALLADEER Raw Gaze Degradation Laboratory (RQ1 &amp; RQ2)
            </h2>
            <p className="text-xs text-[#53685B] dark:text-slate-400 max-w-3xl leading-relaxed">
              Removes actual gaze samples using the original Colab notebook <code className="font-mono">degrade()</code> rules (random sample loss or randomly selected 2.0 s segments), recomputes SQI and all <code className="font-mono">feature_extraction.py</code> gaze and interruption features, and evaluates the four fitted pipelines (<code className="font-mono">rf_gaze</code>, <code className="font-mono">rf_gaze_int</code>, <code className="font-mono">xgb_gaze</code>, <code className="font-mono">xgb_gaze_int</code>) with genuine TreeExplainer SHAP. Single-recording experiments never fabricate population ROC-AUC.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label className="cursor-pointer inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#1E3E29] dark:text-slate-200 bg-[#F6F8F6] dark:bg-[#0A120E] hover:bg-[#EDF6EB] dark:hover:bg-[#172A20] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl transition-colors">
              <UploadCloud className="w-4 h-4 text-[#3F7D35] dark:text-[#34D399]" />
              <span>Upload Raw Gaze CSV</span>
              <input
                type="file"
                accept=".csv,.tsv,.txt"
                onChange={handleUploadRawCsv}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={() => setRunNonce(n => n + 1)}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1E3E29] hover:bg-[#152E1E] dark:bg-[#3F7D35] dark:hover:bg-[#5A9E47] disabled:opacity-50 rounded-xl transition-colors"
            >
              {isLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              <span>Run Degradation</span>
            </button>
          </div>
        </div>

        {/* Recording Source Selector */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 space-y-2">
            <label className="block text-xs font-semibold text-[#14241B] dark:text-slate-200">
              Synthetic 60 Hz BALLADEER Recording (Privacy-Safe Demonstration Cohort)
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {recordings.map(rec => {
                const active = !customUpload && selectedRecordingId === rec.id;
                return (
                  <button
                    key={rec.id}
                    type="button"
                    onClick={() => {
                      setCustomUpload(null);
                      setSelectedRecordingId(rec.id);
                      setAge(rec.age);
                    }}
                    className={`p-3 rounded-xl border text-left transition-colors ${
                      active
                        ? 'bg-[#EDF6EB] dark:bg-[#152E1E] border-[#3F7D35] dark:border-[#34D399]'
                        : 'bg-[#F6F8F6] dark:bg-[#0A120E] border-[#DCE5DE] dark:border-[#21382B] hover:border-[#3F7D35]/50'
                    }`}
                  >
                    <div className="text-xs font-bold text-[#1E3E29] dark:text-white truncate">
                      {rec.title.replace('Synthetic 60 Hz BALLADEER · ', '')}
                    </div>
                    <div className="text-[11px] font-mono text-[#53685B] dark:text-slate-400 mt-1 tabular-nums">
                      {rec.n_samples.toLocaleString()} pts · SQI {rec.baseline_sqi.toFixed(2)}
                    </div>
                  </button>
                );
              })}
            </div>
            {customUpload && (
              <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#EDF6EB] dark:bg-[#152E1E] border border-[#3F7D35]/40 text-xs font-mono text-[#1E3E29] dark:text-[#A7F3D0]">
                <span>
                  Custom CSV active: {customUpload.filename} ({customUpload.samples.length.toLocaleString()} samples · {customUpload.timestampUnit})
                </span>
                <button
                  type="button"
                  onClick={() => setCustomUpload(null)}
                  className="underline font-semibold"
                >
                  Clear
                </button>
              </div>
            )}
            {uploadError && (
              <div className="text-xs text-amber-700 dark:text-amber-400 font-mono">
                {uploadError}
              </div>
            )}
          </div>

          {/* Loss Mode, Percentage, Seed & Age */}
          <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#F6F8F6] dark:bg-[#0A120E] p-4 rounded-xl border border-[#DCE5DE] dark:border-[#21382B]">
            <div className="sm:col-span-2 space-y-1.5">
              <div className="text-xs font-semibold text-[#14241B] dark:text-slate-200">
                Sample Removal Mechanism
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setLossKind('random')}
                  className={`p-2.5 rounded-lg border text-left text-xs transition-colors ${
                    lossKind === 'random'
                      ? 'bg-white dark:bg-[#101D16] border-[#3F7D35] dark:border-[#34D399] font-semibold text-[#1E3E29] dark:text-white'
                      : 'border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-400'
                  }`}
                >
                  <div>Random Samples</div>
                  <div className="text-[10px] font-normal opacity-80">Splits continuous dwells</div>
                </button>
                <button
                  type="button"
                  onClick={() => setLossKind('segment')}
                  className={`p-2.5 rounded-lg border text-left text-xs transition-colors ${
                    lossKind === 'segment'
                      ? 'bg-white dark:bg-[#101D16] border-[#3F7D35] dark:border-[#34D399] font-semibold text-[#1E3E29] dark:text-white'
                      : 'border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-400'
                  }`}
                >
                  <div>2-Second Segments</div>
                  <div className="text-[10px] font-normal opacity-80">Drops whole 2.0s blocks</div>
                </button>
              </div>
            </div>

            <div className="sm:col-span-2">
              <div className="flex justify-between text-xs mb-1">
                <span className="font-semibold text-[#14241B] dark:text-slate-200">
                  Degradation Level (% Removed)
                </span>
                <span className="font-mono font-bold text-[#3F7D35] dark:text-[#34D399] tabular-nums">
                  {lossPct}%
                </span>
              </div>
              <input
                type="range"
                min="0"
                max="85"
                step="5"
                value={lossPct}
                onChange={e => setLossPct(Number(e.target.value))}
                className="w-full accent-[#3F7D35] dark:accent-[#34D399] cursor-pointer"
              />
              <div className="flex justify-between text-[10px] font-mono text-[#53685B] dark:text-slate-400">
                <span>0%</span>
                <span>20%</span>
                <span>40%</span>
                <span>60%</span>
                <span>85%</span>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#14241B] dark:text-slate-300 mb-1">
                Reproducible Seed
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={0}
                  max={999999}
                  value={seed}
                  onChange={e => setSeed(Math.max(0, Number(e.target.value) || 0))}
                  className="w-20 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-[#101D16] border border-[#DCE5DE] dark:border-[#21382B] rounded-lg text-[#14241B] dark:text-white"
                />
                <div className="flex gap-1">
                  {[0, 7, 42].map(presetSeed => (
                    <button
                      key={presetSeed}
                      type="button"
                      onClick={() => setSeed(presetSeed)}
                      className={`px-2 py-1 text-[10px] font-mono rounded border ${
                        seed === presetSeed
                          ? 'bg-[#1E3E29] text-white border-[#1E3E29]'
                          : 'bg-white dark:bg-[#101D16] border-[#DCE5DE] dark:border-[#21382B] text-[#53685B]'
                      }`}
                    >
                      {presetSeed}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#14241B] dark:text-slate-300 mb-1">
                AgeAdjust Age ({age} yrs)
              </label>
              <input
                type="range"
                min="6"
                max="18"
                step="1"
                value={age}
                onChange={e => setAge(Number(e.target.value))}
                className="w-full accent-[#1E3E29] dark:accent-[#34D399] cursor-pointer mt-1.5"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 flex items-center justify-between gap-4 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
            <span>
              <strong>Raw-Sample Degradation Unavailable:</strong> {error}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setRunNonce(n => n + 1)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white dark:bg-[#101D16] border border-amber-300 dark:border-amber-700 font-semibold shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Initial Loading State */}
      {!result && isLoading && !error && (
        <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-8 flex items-center justify-center gap-3 text-xs font-mono text-[#53685B] dark:text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-[#3F7D35]" />
          <span>Removing raw gaze samples, recomputing feature_extraction.py, and running TreeExplainer SHAP across 4 pipelines...</span>
        </div>
      )}

      {/* Experiment Results */}
      {result && (
        <>
          {/* 1. Recomputed SQI & Sample Retention KPIs */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <div className="bg-white dark:bg-[#101D16] p-4 rounded-2xl border border-[#DCE5DE] dark:border-[#21382B]">
              <div className="text-[11px] font-mono text-[#53685B] dark:text-slate-400">RECOMPUTED SQI</div>
              <div className="flex items-baseline gap-2 mt-1 font-mono tabular-nums">
                <span className="text-sm text-[#53685B] line-through">
                  {result.quality.baseline.q_SQI?.toFixed(3)}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-[#53685B]" />
                <span className="text-xl font-bold text-[#1E3E29] dark:text-white">
                  {result.quality.degraded.q_SQI?.toFixed(3)}
                </span>
              </div>
              <div className="text-[11px] font-mono text-amber-600 dark:text-amber-400 mt-0.5 tabular-nums">
                ΔSQI {result.quality.sqi_delta >= 0 ? `+${result.quality.sqi_delta.toFixed(3)}` : result.quality.sqi_delta.toFixed(3)}
              </div>
            </div>

            <div className="bg-white dark:bg-[#101D16] p-4 rounded-2xl border border-[#DCE5DE] dark:border-[#21382B]">
              <div className="text-[11px] font-mono text-[#53685B] dark:text-slate-400">SAMPLES RETAINED</div>
              <div className="text-xl font-mono font-bold text-[#1E3E29] dark:text-white mt-1 tabular-nums">
                {result.visualization.degraded_sample_count.toLocaleString()}
              </div>
              <div className="text-[11px] font-mono text-[#53685B] dark:text-slate-400 mt-0.5 tabular-nums">
                {result.visualization.actual_removed_pct.toFixed(1)}% removed of {result.visualization.original_sample_count.toLocaleString()}
              </div>
            </div>

            <div className="bg-white dark:bg-[#101D16] p-4 rounded-2xl border border-[#DCE5DE] dark:border-[#21382B]">
              <div className="text-[11px] font-mono text-[#53685B] dark:text-slate-400">VALID RATIO (q_valid)</div>
              <div className="text-xl font-mono font-bold text-[#1E3E29] dark:text-white mt-1 tabular-nums">
                {((result.quality.degraded.q_valid_ratio ?? 0) * 100).toFixed(1)}%
              </div>
              <div className="text-[11px] font-mono text-[#53685B] dark:text-slate-400 mt-0.5 tabular-nums">
                Baseline {((result.quality.baseline.q_valid_ratio ?? 0) * 100).toFixed(1)}%
              </div>
            </div>

            <div className="bg-white dark:bg-[#101D16] p-4 rounded-2xl border border-[#DCE5DE] dark:border-[#21382B]">
              <div className="text-[11px] font-mono text-[#53685B] dark:text-slate-400">GAPS (&gt;0.10s)</div>
              <div className="text-xl font-mono font-bold text-amber-600 dark:text-amber-400 mt-1 tabular-nums">
                {Math.round(result.quality.degraded.q_n_gaps ?? 0)}
              </div>
              <div className="text-[11px] font-mono text-[#53685B] dark:text-slate-400 mt-0.5 tabular-nums">
                Baseline {Math.round(result.quality.baseline.q_n_gaps ?? 0)} gaps
              </div>
            </div>

            <div className="bg-white dark:bg-[#101D16] p-4 rounded-2xl border border-[#DCE5DE] dark:border-[#21382B]">
              <div className="text-[11px] font-mono text-[#53685B] dark:text-slate-400">LONGEST GAP</div>
              <div className="text-xl font-mono font-bold text-[#1E3E29] dark:text-white mt-1 tabular-nums">
                {(result.quality.degraded.q_longest_gap_s ?? 0).toFixed(2)}s
              </div>
              <div className="text-[11px] font-mono text-[#53685B] dark:text-slate-400 mt-0.5 tabular-nums">
                Baseline {(result.quality.baseline.q_longest_gap_s ?? 0).toFixed(2)}s
              </div>
            </div>
          </div>

          {/* 2. Original vs Degraded Gaze Visualizations */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Timeline Coverage SVG */}
            <div className="lg:col-span-7 bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#1E3E29] dark:text-white">
                    Original vs. Degraded Gaze Timeline ({result.visualization.duration_s.toFixed(0)}s)
                  </h3>
                  <p className="text-[11px] text-[#53685B] dark:text-slate-400">
                    Each bar shows sample retention per time bin; light amber backdrop indicates dropped samples.
                  </p>
                </div>
                <div className="flex items-center gap-3 text-[11px] font-mono">
                  <span className="flex items-center gap-1.5 text-[#3F7D35] dark:text-[#34D399]">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#3F7D35] inline-block" />
                    Retained
                  </span>
                  <span className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                    <span className="w-2.5 h-2.5 rounded-xs bg-amber-300 dark:bg-amber-700 inline-block" />
                    Removed
                  </span>
                </div>
              </div>

              <svg
                viewBox="0 0 600 150"
                className="w-full h-40 bg-[#F6F8F6] dark:bg-[#0A120E] rounded-xl border border-[#DCE5DE] dark:border-[#21382B]"
                role="img"
                aria-label="Original versus degraded gaze sample timeline"
              >
                {(() => {
                  const bins = result.visualization.timeline_bins;
                  const maxOrig = Math.max(1, ...bins.map(b => b.original_samples));
                  const padX = 12;
                  const padY = 14;
                  const plotW = 600 - padX * 2;
                  const plotH = 150 - padY * 2 - 14;
                  const barW = plotW / Math.max(1, bins.length);

                  return (
                    <>
                      {bins.map((b, i) => {
                        const x = padX + i * barW;
                        const origH = (b.original_samples / maxOrig) * plotH;
                        const degH = (b.degraded_samples / maxOrig) * plotH;
                        const baseY = padY + plotH;
                        return (
                          <g key={i}>
                            {/* Removed portion (original envelope in amber) */}
                            <rect
                              x={x + 0.8}
                              y={baseY - origH}
                              width={Math.max(1.5, barW - 1.6)}
                              height={origH}
                              fill="#F59E0B"
                              fillOpacity={0.35}
                              rx={1}
                            />
                            {/* Retained samples in deep forest green */}
                            <rect
                              x={x + 0.8}
                              y={baseY - degH}
                              width={Math.max(1.5, barW - 1.6)}
                              height={degH}
                              fill="#3F7D35"
                              rx={1}
                            />
                          </g>
                        );
                      })}
                      <text x={padX} y={142} fontSize="9" fill="#64748B" fontFamily="monospace">
                        0s
                      </text>
                      <text x={285} y={142} fontSize="9" fill="#64748B" fontFamily="monospace">
                        {Math.round(result.visualization.duration_s / 2)}s
                      </text>
                      <text x={552} y={142} fontSize="9" fill="#64748B" fontFamily="monospace">
                        {Math.round(result.visualization.duration_s)}s
                      </text>
                    </>
                  );
                })()}
              </svg>

              {result.visualization.top_degraded_gaps.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#53685B] dark:text-slate-400">
                  <span className="font-semibold text-[#14241B] dark:text-slate-300">
                    Largest Degraded Gaps:
                  </span>
                  {result.visualization.top_degraded_gaps.slice(0, 5).map((g, idx) => (
                    <span
                      key={idx}
                      className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-300 tabular-nums"
                    >
                      {g.duration.toFixed(2)}s @ {g.start.toFixed(1)}s
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* 14 x 47 BALLADEER Grid Scan Overlay SVG */}
            <div className="lg:col-span-5 bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#1E3E29] dark:text-white">
                    14 × 47 Robots ROI Grid Overlay
                  </h3>
                  <p className="text-[11px] text-[#53685B] dark:text-slate-400">
                    Original gaze points (amber) vs retained degraded points (green).
                  </p>
                </div>
                <span className="text-[11px] font-mono text-[#53685B] dark:text-slate-400">
                  seed={result.config.seed}
                </span>
              </div>

              <svg
                viewBox="0 0 470 160"
                className="w-full h-40 bg-[#0A120E] rounded-xl border border-[#21382B]"
                role="img"
                aria-label="Original versus degraded gaze points on 14 by 47 Robots grid"
              >
                {/* Faint grid guides */}
                {[0, 3, 7, 10, 13].map(r => (
                  <line
                    key={`r-${r}`}
                    x1={10}
                    x2={460}
                    y1={12 + (r / 13) * 136}
                    y2={12 + (r / 13) * 136}
                    stroke="#1F382B"
                    strokeWidth={0.7}
                  />
                ))}
                {[0, 12, 23, 35, 46].map(c => (
                  <line
                    key={`c-${c}`}
                    y1={12}
                    y2={148}
                    x1={10 + (c / 46) * 450}
                    x2={10 + (c / 46) * 450}
                    stroke="#1F382B"
                    strokeWidth={0.7}
                  />
                ))}

                {/* Original sample overlay */}
                {result.visualization.original_points.map((pt, idx) => (
                  <circle
                    key={`o-${idx}`}
                    cx={10 + (Math.min(46, Math.max(0, pt.col)) / 46) * 450}
                    cy={12 + (Math.min(13, Math.max(0, pt.row)) / 13) * 136}
                    r={2.2}
                    fill="#F59E0B"
                    fillOpacity={0.32}
                  />
                ))}

                {/* Degraded retained samples */}
                {result.visualization.degraded_points.map((pt, idx) => (
                  <circle
                    key={`d-${idx}`}
                    cx={10 + (Math.min(46, Math.max(0, pt.col)) / 46) * 450}
                    cy={12 + (Math.min(13, Math.max(0, pt.row)) / 13) * 136}
                    r={2.1}
                    fill="#34D399"
                    fillOpacity={0.85}
                  />
                ))}
              </svg>

              <div className="flex items-center justify-between text-[11px] font-mono text-[#53685B] dark:text-slate-400">
                <span>Col 0 → 46 (47 cols)</span>
                <span>Row 0 → 13 (14 rows)</span>
              </div>
            </div>
          </div>

          {/* 3. 4-Model Comparison: RF Gaze, RF Gaze+Int, XGB Gaze, XGB Gaze+Int */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[#3F7D35] dark:text-[#34D399]" />
                <h3 className="text-sm font-bold text-[#1E3E29] dark:text-white">
                  Actual Fitted Pipeline Inference &amp; TreeExplainer SHAP Shifts (4 Models)
                </h3>
              </div>
              <span className="text-[11px] font-mono text-[#53685B] dark:text-slate-400">
                Single recording evaluation · No population ROC-AUC fabricated
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {modelSummaries.map(m => {
                const isIntModel = m.feature_set === 'gaze+int';
                const baseProbPct = (m.baseline.probability_adhd * 100).toFixed(1);
                const degProbPct = (m.degraded.probability_adhd * 100).toFixed(1);
                const deltaPct = (m.score_delta * 100).toFixed(1);
                const baseIntShare =
                  m.baseline.interruption_shap_share !== null
                    ? `${(m.baseline.interruption_shap_share * 100).toFixed(1)}%`
                    : null;
                const degIntShare =
                  m.degraded.interruption_shap_share !== null
                    ? `${(m.degraded.interruption_shap_share * 100).toFixed(1)}%`
                    : null;

                return (
                  <div
                    key={m.model_name}
                    className={`bg-white dark:bg-[#101D16] rounded-2xl border p-5 space-y-4 ${
                      m.prediction_flipped
                        ? 'border-amber-400 dark:border-amber-600'
                        : 'border-[#DCE5DE] dark:border-[#21382B]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 text-xs font-mono font-bold text-[#1E3E29] dark:text-[#A7F3D0]">
                          <span>{m.model_name}</span>
                          <span className="text-[10px] font-normal text-[#53685B] dark:text-slate-400">
                            {m.model_family} · {m.feature_set} ({m.n_features}f) · cutoff {m.threshold.toFixed(2)}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-[#53685B] dark:text-slate-400 mt-0.5">
                          SHAP scale: {m.output_scale}
                          {m.degraded.shap_additivity_error !== null
                            ? ` · additivity err ${m.degraded.shap_additivity_error.toExponential(1)}`
                            : ''}
                        </div>
                      </div>

                      {m.prediction_flipped ? (
                        <span className="px-2 py-0.5 text-[10px] font-mono font-bold rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 shrink-0">
                          CLASS FLIPPED
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 text-[10px] font-mono font-semibold rounded bg-[#EDF6EB] dark:bg-[#152E1E] text-[#3F7D35] dark:text-[#34D399] shrink-0">
                          CLASS STABLE
                        </span>
                      )}
                    </div>

                    {/* Baseline vs Degraded Score */}
                    <div className="grid grid-cols-3 gap-2 p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] font-mono text-xs tabular-nums">
                      <div>
                        <div className="text-[10px] text-[#53685B] dark:text-slate-400">BASELINE</div>
                        <div className="font-bold text-sm text-[#14241B] dark:text-white mt-0.5">
                          {baseProbPct}%
                        </div>
                        <div className="text-[10px] text-[#53685B] dark:text-slate-400">
                          {m.baseline.predicted_label}
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] text-[#53685B] dark:text-slate-400">DEGRADED</div>
                        <div className="font-bold text-sm text-[#14241B] dark:text-white mt-0.5">
                          {degProbPct}%
                        </div>
                        <div className="text-[10px] text-[#53685B] dark:text-slate-400">
                          {m.degraded.predicted_label}
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] text-[#53685B] dark:text-slate-400">Δ P(ADHD)</div>
                        <div
                          className={`font-bold text-sm mt-0.5 ${
                            Math.abs(m.score_delta) >= 0.05
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-[#3F7D35] dark:text-[#34D399]'
                          }`}
                        >
                          {m.score_delta >= 0 ? `+${deltaPct}%` : `${deltaPct}%`}
                        </div>
                        {isIntModel && baseIntShare && degIntShare && (
                          <div className="text-[10px] text-[#53685B] dark:text-slate-400">
                            Int SHAP {baseIntShare}→{degIntShare}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Top SHAP Contribution Shifts */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-mono font-semibold text-[#53685B] dark:text-slate-400">
                        LARGEST SHAP CONTRIBUTION SHIFTS (Degraded − Baseline)
                      </div>
                      {m.top_shap_shifts.slice(0, 4).map(shift => (
                        <div
                          key={shift.feature}
                          className="flex items-center justify-between gap-2 text-xs py-1 border-b border-[#DCE5DE]/60 dark:border-[#21382B]/70 last:border-0"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`text-[10px] font-mono px-1.5 py-0.5 rounded shrink-0 ${
                                shift.group === 'interruption'
                                  ? 'bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                                  : 'bg-[#EDF6EB] dark:bg-[#152E1E] text-[#1E3E29] dark:text-[#A7F3D0]'
                              }`}
                            >
                              {shift.group === 'interruption' ? 'int' : 'gaze'}
                            </span>
                            <span className="font-mono text-[#14241B] dark:text-slate-200 truncate">
                              {shift.feature}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                            <span className="text-[10px] text-[#53685B] dark:text-slate-400">
                              {shift.baseline_shap.toFixed(3)}→{shift.degraded_shap.toFixed(3)}
                            </span>
                            <span
                              className={`font-bold inline-flex items-center gap-0.5 ${
                                shift.delta_shap >= 0
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-[#3F7D35] dark:text-[#34D399]'
                              }`}
                            >
                              {shift.delta_shap >= 0 ? (
                                <TrendingUp className="w-3 h-3" />
                              ) : (
                                <TrendingDown className="w-3 h-3" />
                              )}
                              {shift.delta_shap >= 0
                                ? `+${shift.delta_shap.toFixed(4)}`
                                : shift.delta_shap.toFixed(4)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 4. Recomputed Gaze & Interruption Feature Deltas Table */}
          <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#1E3E29] dark:text-white">
                  Recomputed Gaze &amp; Interruption Features (Authoritative <code className="font-mono">feature_extraction.py</code>)
                </h3>
                <p className="text-[11px] text-[#53685B] dark:text-slate-400">
                  Exact feature values recomputed directly from the degraded raw gaze time series.
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-lg text-xs font-mono">
                {(['all', 'gaze', 'interruption'] as const).map(grp => (
                  <button
                    key={grp}
                    type="button"
                    onClick={() => setFeatureGroupFilter(grp)}
                    className={`px-2.5 py-1 rounded-md transition-colors ${
                      featureGroupFilter === grp
                        ? 'bg-[#1E3E29] dark:bg-[#3F7D35] text-white font-semibold'
                        : 'text-[#53685B] dark:text-slate-400'
                    }`}
                  >
                    {grp === 'all' ? 'All' : grp === 'gaze' ? 'Gaze (et_*)' : 'Interruption (int_*)'}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto max-h-72 overflow-y-auto border border-[#DCE5DE] dark:border-[#21382B] rounded-xl">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-[#F6F8F6] dark:bg-[#0A120E] border-b border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-400 sticky top-0">
                  <tr>
                    <th className="px-3 py-2">Feature</th>
                    <th className="px-3 py-2">Group</th>
                    <th className="px-3 py-2 text-right">Baseline</th>
                    <th className="px-3 py-2 text-right">Degraded</th>
                    <th className="px-3 py-2 text-right">Delta</th>
                    <th className="px-3 py-2 text-right">% Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE5DE]/60 dark:divide-[#21382B] tabular-nums">
                  {filteredFeatureDeltas.slice(0, 24).map(row => (
                    <tr key={row.feature} className="hover:bg-[#F6F8F6]/70 dark:hover:bg-[#172A20]/50">
                      <td className="px-3 py-2 font-semibold text-[#14241B] dark:text-white">
                        {row.feature}
                      </td>
                      <td className="px-3 py-2 text-[11px] text-[#53685B] dark:text-slate-400">
                        {row.group}
                      </td>
                      <td className="px-3 py-2 text-right text-[#53685B] dark:text-slate-300">
                        {row.baseline !== null ? row.baseline.toFixed(4) : 'NaN'}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold text-[#14241B] dark:text-white">
                        {row.degraded !== null ? row.degraded.toFixed(4) : 'NaN'}
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-semibold ${
                          row.delta === null
                            ? 'text-[#53685B]'
                            : Math.abs(row.delta) > 0.001
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-[#3F7D35] dark:text-[#34D399]'
                        }`}
                      >
                        {row.delta !== null
                          ? `${row.delta >= 0 ? '+' : ''}${row.delta.toFixed(4)}`
                          : '—'}
                      </td>
                      <td className="px-3 py-2 text-right text-[#53685B] dark:text-slate-400">
                        {row.pct_change !== null
                          ? `${row.pct_change >= 0 ? '+' : ''}${row.pct_change.toFixed(1)}%`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
