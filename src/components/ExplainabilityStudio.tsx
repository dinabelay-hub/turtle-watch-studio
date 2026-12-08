import React, { useEffect, useState } from 'react';
import { runDegradationComparisonAsync } from '../services/mlModel';
import { MLPrediction } from '../types';
import {
  Brain,
  Sliders,
  TrendingUp,
  TrendingDown,
  Layers,
  HelpCircle,
  Activity,
  CheckCircle2,
  AlertCircle,
  ChevronRight,
  Loader2,
} from 'lucide-react';

export const ExplainabilityStudio: React.FC = () => {
  const [lossLevel, setLossLevel] = useState<number>(40);
  const [lossType, setLossType] = useState<'fragmented' | 'block'>('fragmented');
  const [simResult, setSimResult] = useState<{
    sqiScore: number;
    gazeOnlyPrediction: MLPrediction;
    gazePlusIntPrediction: MLPrediction;
  } | null>(null);
  const [simError, setSimError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    setSimError(null);

    const sampleFeatures = {
      et_dwell_mean_s: 0.42,
      et_dwell_sd_s: 0.38,
      et_dwell_cv: 0.90,
      et_dwell_max_s: 2.2,
      short_dwell_ratio: 0.32,
      et_row_sd: 1.25,
      spatial_entropy: 3.1,
      et_trans_dist_mean: 5.2,
      et_trans_dist_sd: 2.1,
      direction_entropy: 2.4,
      et_dwell_rate_change: -0.22,
      et_dwells_per_min_q1: 38,
      interruption_frequency_per_min: 7.5,
      mean_interruption_duration_s: 1.6,
      total_gap_time_s: 22,
      longest_gap_s: 3.2,
    };

    const timer = window.setTimeout(async () => {
      try {
        const res = await runDegradationComparisonAsync(
          sampleFeatures,
          11,
          lossLevel,
          lossType,
          'rf_gaze',
          'rf_gaze_int',
          controller.signal
        );
        if (!controller.signal.aborted) {
          setSimResult(res);
          setSimError(null);
          setIsLoading(false);
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || controller.signal.aborted) return;
        setSimResult(null);
        setSimError(
          err?.message ||
            'Python ML inference service is unavailable. No simulated prediction was substituted.'
        );
        setIsLoading(false);
      }
    }, 150);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [lossLevel, lossType]);

  // Table 4.15 data from paper
  const degradationTableData = [
    { loss: '0% (Clean)', rfStd: 0.64, rfAug: 0.70, svmStd: 0.66, svmAug: 0.71, lrStd: 0.54, lrAug: 0.57 },
    { loss: '40% Frag.', rfStd: 0.65, rfAug: 0.67, svmStd: 0.53, svmAug: 0.68, lrStd: 0.43, lrAug: 0.52 },
    { loss: '60% Frag.', rfStd: 0.63, rfAug: 0.68, svmStd: 0.46, svmAug: 0.61, lrStd: 0.37, lrAug: 0.45 },
    { loss: '90% Frag.', rfStd: 0.57, rfAug: 0.64, svmStd: 0.50, svmAug: 0.52, lrStd: 0.39, lrAug: 0.52 },
    { loss: '60% Block', rfStd: 0.62, rfAug: 0.64, svmStd: 0.61, svmAug: 0.64, lrStd: 0.47, lrAug: 0.53 },
  ];

  return (
    <div className="w-full max-w-7xl mx-auto space-y-8">
      {/* Page Title */}
      <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            AI Model Explainability & Degradation Laboratory
          </h1>
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1">
            <span>BALLADEER Benchmark Validation</span>
            <span aria-hidden="true">·</span>
            <span>SHAP TreeExplainer Attributions</span>
            <span aria-hidden="true">·</span>
            <span>Age-Confound Residualization</span>
            <span aria-hidden="true">·</span>
            <span>RQ1–RQ5 Analyses</span>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs font-mono bg-cyan-50 dark:bg-cyan-950/40 text-cyan-700 dark:text-cyan-300 px-3.5 py-2 rounded-xl border border-cyan-200 dark:border-cyan-800">
          <Brain className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          <span>Recommended Model: RF Combined (ROC-AUC 0.697)</span>
        </div>
      </div>

      {/* Section 1: Figure 4.11 Key Feature Attributions & Directions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Key Predictive Features & Effect Directions (Figure 4.11)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Evaluated with TreeExplainer SHAP (RF), Permutation (SVM), and Standardized Coefficients (LR).
              </p>
            </div>
            <span className="text-xs font-mono text-slate-400">Section 4.3.3.1</span>
          </div>

          <div className="space-y-3">
            {[
              {
                feature: 'et_dwell_sd_s (Dwell Duration SD)',
                rf: '#4',
                svm: '#2',
                lr: '#1',
                direction: 'ADHD',
                desc: 'Higher standard deviation in dwell length indicates less consistent visual attention and higher distractibility.',
                impactVal: '+0.28',
              },
              {
                feature: 'et_dwell_cv (Dwell Coeff. of Variation)',
                rf: '#3',
                svm: '#1',
                lr: '–',
                direction: 'ADHD',
                desc: 'Relative variability of fixation durations. Strongest overall marker in all three classifiers.',
                impactVal: '+0.25',
              },
              {
                feature: 'et_dwell_rate_change (Scan Decay)',
                rf: '#1',
                svm: '–',
                lr: '–',
                direction: 'ADHD*',
                desc: 'Drop in fixation rate between Q1 and Q4 of the assessment. Larger drops strongly push towards ADHD.',
                impactVal: '+0.32',
              },
              {
                feature: 'et_row_sd (Vertical Spread)',
                rf: '#2',
                svm: '–',
                lr: '#2',
                direction: 'Control',
                desc: 'Broader vertical exploration indicates comprehensive task engagement typical of control subjects.',
                impactVal: '-0.24',
              },
              {
                feature: 'et_dwell_max_s (Max Fixation Dwell)',
                rf: '#5',
                svm: '#3',
                lr: '–',
                direction: 'ADHD',
                desc: 'Prolonged static staring spells interleaved with rapid saccades push towards ADHD.',
                impactVal: '+0.19',
              },
              {
                feature: 'et_trans_dist_mean (Transition Distance)',
                rf: '#8',
                svm: '#11',
                lr: '–',
                direction: 'Control',
                desc: 'Higher transition distance reflects deliberate wide saccadic movements across stimulus zones.',
                impactVal: '-0.15',
              },
            ].map((f, i) => (
              <div
                key={i}
                className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white font-mono">
                      {f.feature}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      [RF: {f.rf} · SVM: {f.svm} · LR: {f.lr}]
                    </span>
                  </div>
                  <p className="text-slate-500 dark:text-slate-400 text-[11px] leading-relaxed max-w-xl">
                    {f.desc}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0 self-end sm:self-center">
                  <span className={`inline-flex items-center gap-1 font-mono font-semibold px-2.5 py-1 rounded-md text-xs ${
                    f.direction.startsWith('ADHD')
                      ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                      : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                  }`}>
                    {f.direction.startsWith('ADHD') ? (
                      <TrendingUp className="w-3.5 h-3.5" />
                    ) : (
                      <TrendingDown className="w-3.5 h-3.5" />
                    )}
                    Pushes to {f.direction}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Section 2: Model Configurations & Benchmarks (Table 4.11 & 4.12) */}
        <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
          <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Model Performance Comparison (Table 4.12)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              5-fold participant-level stratified cross-validation (126 children).
            </p>
          </div>

          <div className="space-y-3">
            {/* Random Forest */}
            <div className="p-4 rounded-xl bg-cyan-50/50 dark:bg-cyan-950/20 border border-cyan-200 dark:border-cyan-800/60 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900 dark:text-white text-xs">
                  Random Forest (Combined)
                </span>
                <span className="text-[10px] font-mono text-cyan-700 dark:text-cyan-300 font-semibold px-1.5 py-0.5 rounded bg-cyan-100 dark:bg-cyan-900/60">
                  TOP PERFORMER
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2 bg-white dark:bg-slate-900 rounded-lg border border-cyan-100 dark:border-cyan-900">
                  <div className="text-[10px] text-slate-400 font-mono">ROC-AUC</div>
                  <div className="font-mono font-bold text-cyan-600 dark:text-cyan-400 text-sm mt-0.5">
                    0.697
                  </div>
                </div>
                <div className="p-2 bg-white dark:bg-slate-900 rounded-lg border border-cyan-100 dark:border-cyan-900">
                  <div className="text-[10px] text-slate-400 font-mono">Sensitivity</div>
                  <div className="font-mono font-bold text-slate-800 dark:text-slate-200 text-sm mt-0.5">
                    0.755
                  </div>
                </div>
                <div className="p-2 bg-white dark:bg-slate-900 rounded-lg border border-cyan-100 dark:border-cyan-900">
                  <div className="text-[10px] text-slate-400 font-mono">Specificity</div>
                  <div className="font-mono font-bold text-slate-800 dark:text-slate-200 text-sm mt-0.5">
                    0.626
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight">
                Combining gaze and behavior helped only RF due to feature selection at splits.
              </p>
            </div>

            {/* SVM */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900 dark:text-white text-xs">
                  SVM (Gaze Only)
                </span>
                <span className="text-[10px] font-mono text-slate-500">RBF Kernel, C=1</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 font-mono">ROC-AUC</div>
                  <div className="font-mono font-bold text-slate-800 dark:text-slate-200 text-sm mt-0.5">
                    0.655
                  </div>
                </div>
                <div className="p-2 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 font-mono">Sensitivity</div>
                  <div className="font-mono font-bold text-slate-800 dark:text-slate-200 text-sm mt-0.5">
                    0.567
                  </div>
                </div>
                <div className="p-2 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 font-mono">Specificity</div>
                  <div className="font-mono font-bold text-slate-800 dark:text-slate-200 text-sm mt-0.5">
                    0.623
                  </div>
                </div>
              </div>
            </div>

            {/* Logistic Regression */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900 dark:text-white text-xs">
                  Logistic Regression (Gaze)
                </span>
                <span className="text-[10px] font-mono text-slate-500">L2, C=1</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 font-mono">ROC-AUC</div>
                  <div className="font-mono font-bold text-slate-800 dark:text-slate-200 text-sm mt-0.5">
                    0.544
                  </div>
                </div>
                <div className="p-2 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 font-mono">Sensitivity</div>
                  <div className="font-mono font-bold text-slate-800 dark:text-slate-200 text-sm mt-0.5">
                    0.505
                  </div>
                </div>
                <div className="p-2 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 font-mono">Specificity</div>
                  <div className="font-mono font-bold text-slate-800 dark:text-slate-200 text-sm mt-0.5">
                    0.530
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-slate-400 leading-tight">
                LR near chance (0.544) indicates the attention boundary is not linearly separable.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Section 3: Controlled Signal Degradation Laboratory (RQ3 & RQ4, Figure 4.10, Table 4.14) */}
      <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Signal Degradation & Robustness Simulator (RQ3 & RQ4)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Testing how missing gaze data affects classification performance and whether augmented training prevents model collapse.
            </p>
          </div>

          <div className="text-xs font-mono text-cyan-700 dark:text-cyan-300 bg-cyan-50 dark:bg-cyan-950/40 px-3 py-1.5 rounded-lg border border-cyan-200 dark:border-cyan-800">
            Live FastAPI: rf_gaze vs rf_gaze_int
          </div>
        </div>

        {/* Degradation Controls */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-slate-50 dark:bg-slate-800/40 p-5 rounded-xl border border-slate-100 dark:border-slate-800">
          <div className="space-y-3">
            <div className="flex justify-between items-center text-xs">
              <span className="font-semibold text-slate-900 dark:text-white">
                Gaze Samples Removed (% Loss)
              </span>
              <span className="font-mono font-bold text-cyan-600 dark:text-cyan-400 text-sm">
                {lossLevel}%
              </span>
            </div>
            <input
              type="range"
              min="0"
              max="90"
              step="10"
              value={lossLevel}
              onChange={e => setLossLevel(Number(e.target.value))}
              className="w-full accent-cyan-600 cursor-pointer"
            />
            <div className="flex justify-between text-[10px] font-mono text-slate-400">
              <span>0% (Clean)</span>
              <span>20%</span>
              <span>40%</span>
              <span>60%</span>
              <span>80%</span>
              <span>90% (Extreme)</span>
            </div>
          </div>

          <div className="space-y-3">
            <span className="block font-semibold text-xs text-slate-900 dark:text-white">
              Loss Degradation Pattern
            </span>
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={() => setLossType('fragmented')}
                className={`p-3 rounded-lg border text-left text-xs transition-colors ${
                  lossType === 'fragmented'
                    ? 'bg-white dark:bg-slate-800 border-cyan-500 dark:border-cyan-400 shadow-xs'
                    : 'bg-slate-100/60 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                }`}
              >
                <div className="font-bold text-slate-900 dark:text-white">Fragmented Loss</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Random single sample dropouts; splits dwells and inflates SD/CV.
                </div>
              </button>

              <button
                onClick={() => setLossType('block')}
                className={`p-3 rounded-lg border text-left text-xs transition-colors ${
                  lossType === 'block'
                    ? 'bg-white dark:bg-slate-800 border-cyan-500 dark:border-cyan-400 shadow-xs'
                    : 'bg-slate-100/60 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                }`}
              >
                <div className="font-bold text-slate-900 dark:text-white">Block Loss</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Whole 2-second dropouts; preserves intra-dwell consistency.
                </div>
              </button>
            </div>
          </div>
        </div>

        {/* Live Simulation Outcomes */}
        {simError ? (
          <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
            <span>
              <strong>Python ML Service Unavailable:</strong> {simError}
            </span>
          </div>
        ) : isLoading && !simResult ? (
          <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 flex items-center justify-center gap-2 text-xs font-mono text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-cyan-600" />
            <span>Querying fitted gaze-only &amp; gaze+interruption pipelines...</span>
          </div>
        ) : simResult ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
              <span className="text-xs text-slate-400 font-mono">Calculated SQI Under Loss</span>
              <div className="text-2xl font-mono font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                {simResult.sqiScore}
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Fragmented loss lowers SQI less than block loss despite doing more harm to dwell features.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
              <span className="text-xs text-slate-400 font-mono">Gaze-Only (rf_gaze)</span>
              <div className="text-2xl font-mono font-bold text-cyan-600 dark:text-cyan-400 mt-1 tabular-nums">
                {simResult.gazeOnlyPrediction.predictedClass} ·{' '}
                {(simResult.gazeOnlyPrediction.probabilityADHD * 100).toFixed(1)}%
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Genuine fitted 37-feature gaze pipeline prediction under {lossLevel}% {lossType} loss.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
              <span className="text-xs text-slate-400 font-mono">Gaze + Int (rf_gaze_int)</span>
              <div className="text-2xl font-mono font-bold text-amber-600 dark:text-amber-400 mt-1 tabular-nums">
                {simResult.gazePlusIntPrediction.predictedClass} ·{' '}
                {(simResult.gazePlusIntPrediction.probabilityADHD * 100).toFixed(1)}%
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Genuine fitted 49-feature gaze + interruption pipeline output.
              </p>
            </div>
          </div>
        ) : null}

        {/* Degradation Benchmark Matrix from Paper */}
        <div className="space-y-2">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Empirical Results Across Loss Levels (Table 4.15 in Project Report)
          </span>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-500">
                <tr>
                  <th className="p-2.5">Loss Condition</th>
                  <th className="p-2.5">Random Forest (Std → Aug)</th>
                  <th className="p-2.5">SVM (Std → Aug)</th>
                  <th className="p-2.5">Logistic Regression (Std → Aug)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {degradationTableData.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                    <td className="p-2.5 font-bold text-slate-900 dark:text-white">{row.loss}</td>
                    <td className="p-2.5 text-cyan-600 dark:text-cyan-400 font-semibold">
                      {row.rfStd} → {row.rfAug}
                    </td>
                    <td className="p-2.5 text-slate-700 dark:text-slate-300">
                      {row.svmStd} → {row.svmAug}
                    </td>
                    <td className="p-2.5 text-slate-500">
                      {row.lrStd} → {row.lrAug}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
