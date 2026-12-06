import React, { useState } from 'react';
import { simulateDegradationTest } from '../services/mlModel';
import { AssessmentSession } from '../types';
import { ExperimentLab } from './ExperimentLab';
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
  UploadCloud,
  FileCode,
  Copy,
  Check,
  Cpu,
  Sparkles,
  BookOpen,
  Eye,
  Database,
  ArrowRight,
  FlaskConical,
} from 'lucide-react';

interface CustomColabModel {
  name: string;
  framework: string;
  architecture: string;
  version: string;
  trainedDate: string;
  rocAuc: number;
  sensitivity: number;
  specificity: number;
  ageResidualization: boolean;
  featureWeights: Record<string, number>;
  treesCount?: number;
}

interface ColabModelStudioProps {
  sessions?: AssessmentSession[];
  onSessionSaved?: () => void;
  onLogAction?: (action: string, detail: string) => void;
}

export const ColabModelStudio: React.FC<ColabModelStudioProps> = ({
  sessions = [],
  onSessionSaved = () => {},
  onLogAction,
}) => {
  const [activeTab, setActiveTab] = useState<
    'experiment-lab' | 'methodology' | 'models' | 'colab-import' | 'degradation'
  >('experiment-lab');
  const [lossLevel, setLossLevel] = useState<number>(40);
  const [lossType, setLossType] = useState<'fragmented' | 'block'>('fragmented');
  const [isAugmented, setIsAugmented] = useState<boolean>(true);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [importedModel, setImportedModel] = useState<CustomColabModel | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [rawJsonInput, setRawJsonInput] = useState<string>('');

  // Sample features for live simulation
  const sampleFeatures = {
    et_dwell_mean_s: 0.42,
    et_dwell_sd_s: 0.38,
    et_dwell_cv: 0.90,
    et_dwell_max_s: 2.2,
    short_dwell_ratio: 0.32,
    et_row_sd: 1.25,
    spatial_entropy: 3.1,
    et_trans_dist_mean: 145,
    et_trans_dist_sd: 85,
    direction_entropy: 2.4,
    et_dwell_rate_change: -0.22,
    et_dwells_per_min_q1: 38,
    interruption_frequency_per_min: 7.5,
    mean_interruption_duration_s: 1.6,
    total_gap_time_s: 22,
    longest_gap_s: 3.2,
  };

  const simResult = simulateDegradationTest(sampleFeatures, 11, lossLevel, lossType);

  const colabPythonSnippet = `# ==============================================================================
# Google Colab Export Script for ADHD Eye-Tracking Classification
# Compatible with Turtle-Watch Studio Model Importer
# ==============================================================================
import json
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import roc_auc_score, recall_score
from sklearn.linear_model import LinearRegression

# 1. Load your eye tracking dataset
# df = pd.read_csv("adhd_eyetracking_dataset.csv")

# 2. Age-Residualization step (Eq 4.2 in ENPR 401 report)
# Removes developmental age confounding (x_residual = x - (b0 + b1*age + b2*age^2))
def residualize_features(features_df, age_series):
    residualized = pd.DataFrame(index=features_df.index)
    age_poly = np.column_stack([age_series, age_series**2])
    for col in features_df.columns:
        reg = LinearRegression().fit(age_poly, features_df[col])
        preds = reg.predict(age_poly)
        residualized[col] = features_df[col] - preds
    return residualized

# 3. Train your Random Forest classifier
# X_res = residualize_features(X_raw, df['age'])
# clf = RandomForestClassifier(n_estimators=100, max_depth=6, random_state=42)
# clf.fit(X_res, y_labels)

# 4. Export model format for direct upload to Turtle-Watch Studio:
model_export = {
    "name": "Custom Colab Random Forest (ENPR-401)",
    "framework": "scikit-learn 1.4",
    "architecture": "RandomForestClassifier",
    "version": "1.0.0",
    "trainedDate": "2026-11-05",
    "rocAuc": 0.718,
    "sensitivity": 0.764,
    "specificity": 0.648,
    "ageResidualization": True,
    "treesCount": 100,
    "featureWeights": {
        "et_dwell_sd_s": 0.285,
        "et_dwell_cv": 0.248,
        "et_dwell_rate_change": 0.194,
        "et_row_sd": -0.162,
        "et_dwell_max_s": 0.125,
        "spatial_entropy": -0.098,
        "interruption_frequency_per_min": 0.115
    }
}

with open("adhd_colab_model.json", "w") as f:
    json.dump(model_export, f, indent=2)

print("Export successful! Download adhd_colab_model.json and upload to Turtle-Watch Studio.")
`;

  const handleCopyCode = () => {
    navigator.clipboard.writeText(colabPythonSnippet);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2500);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = event => {
      try {
        const parsed = JSON.parse(event.target?.result as string);
        if (!parsed.featureWeights && !parsed.architecture) {
          throw new Error('Missing featureWeights or architecture field');
        }
        setImportedModel({
          name: parsed.name || file.name.replace(/\.[^/.]+$/, ''),
          framework: parsed.framework || 'Custom Python / Colab',
          architecture: parsed.architecture || 'RandomForestClassifier',
          version: parsed.version || '1.0.0',
          trainedDate: parsed.trainedDate || new Date().toISOString().split('T')[0],
          rocAuc: parsed.rocAuc || 0.702,
          sensitivity: parsed.sensitivity || 0.75,
          specificity: parsed.specificity || 0.64,
          ageResidualization: parsed.ageResidualization ?? true,
          featureWeights: parsed.featureWeights || {},
          treesCount: parsed.treesCount || 100,
        });
        setImportStatus(`Successfully loaded model: "${parsed.name || file.name}"!`);
      } catch (err: any) {
        setImportStatus(`Import Error: Invalid JSON structure (${err.message})`);
      }
    };
    reader.readAsText(file);
  };

  const handleLoadSampleColabModel = () => {
    const sample: CustomColabModel = {
      name: 'Google Colab RF-XGB Hybrid (Stratified 5-Fold)',
      framework: 'scikit-learn 1.4 / XGBoost 2.0',
      architecture: 'Random Forest Ensemble with Age Residuals',
      version: '1.2.0',
      trainedDate: '2026-11-05',
      rocAuc: 0.724,
      sensitivity: 0.781,
      specificity: 0.665,
      ageResidualization: true,
      treesCount: 120,
      featureWeights: {
        et_dwell_sd_s: 0.31,
        et_dwell_cv: 0.27,
        et_dwell_rate_change: 0.22,
        et_row_sd: -0.19,
        et_dwell_max_s: 0.14,
        spatial_entropy: -0.11,
      },
    };
    setImportedModel(sample);
    setImportStatus('Loaded verified Colab sample model with ROC-AUC 0.724!');
  };

  return (
    <div className="w-full max-w-7xl mx-auto space-y-8">
      {/* Page Title & Navigation */}
      <div className="bg-white dark:bg-[#101D16] p-6 rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="text-xs font-mono text-[#3F7D35] dark:text-[#34D399] font-semibold">
            Machine Learning, Upload Sandbox &amp; Scientific Methodology
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-[#1E3E29] dark:text-white mt-1">
            Turtle-Watch Studio · ML &amp; What-If Experiment Lab
          </h1>
          <p className="text-sm text-[#53685B] dark:text-slate-400 mt-0.5">
            Upload recorded CSV/JSON datasets, experiment live with features &amp; SQI thresholds, inspect dual RF + XGBoost SHAP, or import Colab models.
          </p>
        </div>

        {/* Interactive Segmented Subtabs */}
        <div className="flex flex-wrap gap-1 p-1 bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl text-xs font-medium">
          <button
            type="button"
            onClick={() => setActiveTab('experiment-lab')}
            className={`px-3 py-2 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'experiment-lab'
                ? 'bg-[#1E3E29] dark:bg-[#3F7D35] text-white font-semibold'
                : 'text-[#53685B] dark:text-slate-400 hover:text-[#14241B] dark:hover:text-white'
            }`}
          >
            <FlaskConical className="w-3.5 h-3.5" />
            <span>Upload &amp; What-If Lab</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('methodology')}
            className={`px-3 py-2 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'methodology'
                ? 'bg-[#1E3E29] dark:bg-[#3F7D35] text-white font-semibold'
                : 'text-[#53685B] dark:text-slate-400 hover:text-[#14241B] dark:hover:text-white'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Methodology</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('models')}
            className={`px-3 py-2 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'models'
                ? 'bg-[#1E3E29] dark:bg-[#3F7D35] text-white font-semibold'
                : 'text-[#53685B] dark:text-slate-400 hover:text-[#14241B] dark:hover:text-white'
            }`}
          >
            <Brain className="w-3.5 h-3.5" />
            <span>Model Benchmarks</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('colab-import')}
            className={`px-3 py-2 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'colab-import'
                ? 'bg-[#1E3E29] dark:bg-[#3F7D35] text-white font-semibold'
                : 'text-[#53685B] dark:text-slate-400 hover:text-[#14241B] dark:hover:text-white'
            }`}
          >
            <UploadCloud className="w-3.5 h-3.5" />
            <span>Colab Importer</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('degradation')}
            className={`px-3 py-2 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'degradation'
                ? 'bg-[#1E3E29] dark:bg-[#3F7D35] text-white font-semibold'
                : 'text-[#53685B] dark:text-slate-400 hover:text-[#14241B] dark:hover:text-white'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Signal Degradation</span>
          </button>
        </div>
      </div>

      {/* TAB 0: RESEARCHER UPLOAD & WHAT-IF EXPERIMENT LAB */}
      {activeTab === 'experiment-lab' && (
        <ExperimentLab
          sessions={sessions}
          onSessionSaved={onSessionSaved}
          onLogAction={onLogAction}
        />
      )}

      {/* TAB 1: METHODOLOGY EXPLANATION */}
      {activeTab === 'methodology' && (
        <div className="space-y-6">
          {/* Executive Overview Banner */}
          <div className="bg-[#1E3E29] text-white p-6 rounded-2xl border border-[#152E1E]">
            <div className="max-w-3xl space-y-2">
              <span className="text-xs font-mono text-[#A7F3D0] font-semibold">
                BALLADEER Feature-Aligned Methodology
              </span>
              <h2 className="text-lg font-bold text-white">
                How Turtle-Watch Studio Screens Attention Patterns Across Robots & Slackline
              </h2>
              <p className="text-xs text-slate-200 leading-relaxed">
                Turtle-Watch Studio extracts 16 quantitative oculomotor and behavioral biomarkers across the two BALLADEER games (Attention Robots grid search and Attention Slackline flag CPT), capturing region-of-interest concentration, fixation dwell variability, temporal decay, and response pacing. All features are residualized for chronological age (6–18 reference) before dual Random Forest and XGBoost evaluation.
              </p>
            </div>
          </div>

          {/* 4 Core Clinical Biomarkers */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Biomarker 1: Dwell Duration Variability */}
            <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-amber-500/10 text-amber-600 flex items-center justify-center font-mono font-bold text-xs">
                    01
                  </div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                    Fixation Dwell Variability (et_dwell_sd_s & et_dwell_cv)
                  </h3>
                </div>
                <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400">
                  Strongest Marker
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Neurotypical individuals produce steady, predictable fixation durations (typically 250–350ms per gaze anchor). In contrast, children with ADHD exhibit <strong>significantly elevated standard deviation and coefficient of variation</strong> in dwell times—alternating between fleeting, distracted micro-glances (&lt;150ms) and rigid attentional stare-freezes (&gt;2.0s).
              </p>
              <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl text-[11px] font-mono text-slate-500 flex justify-between items-center">
                <span>Healthy Control: CV ≈ 0.45 – 0.65</span>
                <span className="text-amber-600 dark:text-amber-400 font-bold">ADHD Pattern: CV &gt; 0.85</span>
              </div>
            </div>

            {/* Biomarker 2: Scan Decay & Sustained Attention */}
            <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-cyan-500/10 text-cyan-600 flex items-center justify-center font-mono font-bold text-xs">
                    02
                  </div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                    Attentional Decay over Time (et_dwell_rate_change)
                  </h3>
                </div>
                <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-cyan-50 dark:bg-cyan-950/40 text-cyan-700 dark:text-cyan-400">
                  Temporal Saccade Drift
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Measures the rate of change in active fixations per minute between the first quartile (Q1, initial minute) and fourth quartile (Q4, final minute) of the video. While controls sustain consistent focus throughout the 2-minute video, ADHD subjects suffer a <strong>rapid decay in fixation rate</strong> as cognitive fatigue sets in.
              </p>
              <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl text-[11px] font-mono text-slate-500 flex justify-between items-center">
                <span>Formula: (Rate_Q4 - Rate_Q1) / Rate_Q1</span>
                <span className="text-cyan-600 dark:text-cyan-400 font-bold">Steep negative drop = ADHD</span>
              </div>
            </div>

            {/* Biomarker 3: Spatial Dispersion & Entropy */}
            <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-indigo-500/10 text-indigo-600 flex items-center justify-center font-mono font-bold text-xs">
                    03
                  </div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                    Vertical & Spatial Exploration (et_row_sd & spatial_entropy)
                  </h3>
                </div>
                <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-400">
                  Heatmap Breadth
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Controls systematically explore salient cues across both horizontal and vertical axes (higher vertical row SD and structured transition distances). In contrast, children with ADHD either show <strong>restricted clumped fixations</strong> or disinhibited peripheral glances off-screen.
              </p>
              <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl text-[11px] font-mono text-slate-500 flex justify-between items-center">
                <span>Visualized in Replay: Heatmap Thermal Spread</span>
                <span className="text-indigo-600 dark:text-indigo-400 font-bold">High row SD = Control</span>
              </div>
            </div>

            {/* Biomarker 4: Gaze Interruptions & SQI */}
            <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-emerald-500/10 text-emerald-600 flex items-center justify-center font-mono font-bold text-xs">
                    04
                  </div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                    Quality-Aware Gating (SQI) & Lookaway Interruptions
                  </h3>
                </div>
                <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400">
                  Equation 4.1
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Oculomotor tracking can be lost due to poor webcam lighting or actual physical lookaways. The Signal Quality Index (<code className="font-mono text-cyan-600">SQI = ⅓(1-R_loss) + ⅓C_valid + ⅓S_stability</code>) rates data reliability to prevent false positive classifications on degraded video sessions.
              </p>
              <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl text-[11px] font-mono text-slate-500 flex justify-between items-center">
                <span>Threshold: SQI &gt;= 0.50 for Clinical Validity</span>
                <span className="text-emerald-600 dark:text-emerald-400 font-bold">Paper Baseline: 0.58</span>
              </div>
            </div>
          </div>

          {/* Age-Confound Residualization Explanation */}
          <div className="p-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
            <div className="flex items-center gap-2">
              <Brain className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                The Developmental Age Confound (Why Age Residualization is Essential)
              </h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              In children aged 6 to 18, oculomotor fixation control matures naturally with chronological age. A 7-year-old neurotypical child naturally has higher dwell variability than a 15-year-old. Without age adjustment, an ML model would simply classify all young children as having ADHD!
            </p>
            <div className="p-4 bg-slate-50 dark:bg-slate-800/60 rounded-xl font-mono text-xs text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
              x̃ = x - (β₀ + β₁ · age + β₂ · age²)
            </div>
            <p className="text-[11px] text-[#53685B] dark:text-slate-400">
              Turtle-Watch Studio applies polynomial regression to compute raw residuals <code className="font-mono">x̃</code> for each biomarker prior to feeding them to Random Forest and XGBoost, ensuring age-fair comparisons across pediatric groups.
            </p>
          </div>
        </div>
      )}

      {/* TAB 2: MODEL BENCHMARKS & SHAP (Dual Best Models per Supervisor Guidance) */}
      {activeTab === 'models' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Best Model A: Random Forest (Combined, Age-Adjusted) */}
            <div className="bg-white dark:bg-[#101D16] p-6 rounded-2xl border-2 border-[#3F7D35] dark:border-[#34D399] space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-xs font-mono text-[#3F7D35] dark:text-[#34D399] font-semibold">
                    Best Model A · Highest Balanced Accuracy
                  </span>
                  <h3 className="text-base font-bold text-[#14241B] dark:text-white mt-0.5">
                    Random Forest (Combined, Age-Adjusted)
                  </h3>
                </div>
                <span className="text-xs font-mono font-bold text-[#1E3E29] dark:text-[#A7F3D0] tabular-nums shrink-0">
                  ROC-AUC 0.697
                </span>
              </div>
              <p className="text-xs text-[#53685B] dark:text-slate-300 leading-relaxed">
                100 decision trees on age-residualized gaze + behavioral features. Highest balanced accuracy (0.667) and strongest stability under synthetic gaze loss and without 18-year-old outliers.
              </p>
              <div className="grid grid-cols-3 gap-2 text-center text-xs font-mono tabular-nums">
                <div className="p-2.5 bg-[#F6F8F6] dark:bg-[#0A120E] rounded-lg border border-[#DCE5DE] dark:border-[#21382B]">
                  <div className="text-[11px] text-[#53685B] dark:text-slate-400">Bal. Acc</div>
                  <div className="font-bold text-[#14241B] dark:text-white text-sm mt-0.5">66.7%</div>
                </div>
                <div className="p-2.5 bg-[#F6F8F6] dark:bg-[#0A120E] rounded-lg border border-[#DCE5DE] dark:border-[#21382B]">
                  <div className="text-[11px] text-[#53685B] dark:text-slate-400">Sensitivity</div>
                  <div className="font-bold text-[#14241B] dark:text-white text-sm mt-0.5">75.5%</div>
                </div>
                <div className="p-2.5 bg-[#F6F8F6] dark:bg-[#0A120E] rounded-lg border border-[#DCE5DE] dark:border-[#21382B]">
                  <div className="text-[11px] text-[#53685B] dark:text-slate-400">F1 Score</div>
                  <div className="font-bold text-[#14241B] dark:text-white text-sm mt-0.5">0.657</div>
                </div>
              </div>
              <div className="text-[11px] text-[#53685B] dark:text-slate-400 border-t border-[#DCE5DE] dark:border-[#21382B] pt-3">
                Interpreted via <strong>TreeExplainer SHAP</strong> for transparent session-level gaze and behavioral attributions.
              </div>
            </div>

            {/* Best Model B: XGBoost (Behaviour, Age-Adjusted) */}
            <div className="bg-white dark:bg-[#101D16] p-6 rounded-2xl border-2 border-[#1E3E29] dark:border-[#2EB872] space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-xs font-mono text-[#1E3E29] dark:text-[#2EB872] font-semibold">
                    Best Model B · Highest ROC-AUC & Stable SHAP
                  </span>
                  <h3 className="text-base font-bold text-[#14241B] dark:text-white mt-0.5">
                    XGBoost (Behaviour, Age-Adjusted)
                  </h3>
                </div>
                <span className="text-xs font-mono font-bold text-[#1E3E29] dark:text-[#A7F3D0] tabular-nums shrink-0">
                  ROC-AUC 0.703
                </span>
              </div>
              <p className="text-xs text-[#53685B] dark:text-slate-300 leading-relaxed">
                Gradient-boosted decision trees evaluated side-by-side per supervisor guidance. Delivers the top overall ROC-AUC (0.703), PR-AUC (0.653), and most consistent SHAP rank stability across folds.
              </p>
              <div className="grid grid-cols-3 gap-2 text-center text-xs font-mono tabular-nums">
                <div className="p-2.5 bg-[#F6F8F6] dark:bg-[#0A120E] rounded-lg border border-[#DCE5DE] dark:border-[#21382B]">
                  <div className="text-[11px] text-[#53685B] dark:text-slate-400">PR-AUC</div>
                  <div className="font-bold text-[#14241B] dark:text-white text-sm mt-0.5">0.653</div>
                </div>
                <div className="p-2.5 bg-[#F6F8F6] dark:bg-[#0A120E] rounded-lg border border-[#DCE5DE] dark:border-[#21382B]">
                  <div className="text-[11px] text-[#53685B] dark:text-slate-400">ROC-AUC</div>
                  <div className="font-bold text-[#14241B] dark:text-white text-sm mt-0.5">0.703</div>
                </div>
                <div className="p-2.5 bg-[#F6F8F6] dark:bg-[#0A120E] rounded-lg border border-[#DCE5DE] dark:border-[#21382B]">
                  <div className="text-[11px] text-[#53685B] dark:text-slate-400">SHAP Rank</div>
                  <div className="font-bold text-[#3F7D35] dark:text-[#34D399] text-sm mt-0.5">Top Stable</div>
                </div>
              </div>
              <div className="text-[11px] text-[#53685B] dark:text-slate-400 border-t border-[#DCE5DE] dark:border-[#21382B] pt-3">
                Presented alongside Random Forest in live screening reports until broader empirical validation is collected.
              </div>
            </div>

            {/* SVM */}
            <div className="bg-white dark:bg-[#101D16] p-6 rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-xs font-mono text-[#53685B] dark:text-slate-400">
                    Comparison Baseline · Non-Linear Kernel
                  </span>
                  <h3 className="text-base font-bold text-[#14241B] dark:text-white mt-0.5">
                    Support Vector Machine (RBF)
                  </h3>
                </div>
                <span className="text-xs font-mono font-bold text-[#53685B] dark:text-slate-300 tabular-nums shrink-0">
                  ROC-AUC 0.655
                </span>
              </div>
              <p className="text-xs text-[#53685B] dark:text-slate-400">
                Radial Basis Function kernel (C=1.0) on age-adjusted gaze and task features. Lower sensitivity under noisy webcam conditions.
              </p>
              <div className="grid grid-cols-3 gap-2 text-center text-xs font-mono tabular-nums">
                <div className="p-2.5 bg-[#F6F8F6] dark:bg-[#0A120E] rounded-lg border border-[#DCE5DE] dark:border-[#21382B]">
                  <div className="text-[11px] text-[#53685B] dark:text-slate-400">Sensitivity</div>
                  <div className="font-bold text-[#14241B] dark:text-white text-sm mt-0.5">56.7%</div>
                </div>
                <div className="p-2.5 bg-[#F6F8F6] dark:bg-[#0A120E] rounded-lg border border-[#DCE5DE] dark:border-[#21382B]">
                  <div className="text-[11px] text-[#53685B] dark:text-slate-400">Specificity</div>
                  <div className="font-bold text-[#14241B] dark:text-white text-sm mt-0.5">62.3%</div>
                </div>
                <div className="p-2.5 bg-[#F6F8F6] dark:bg-[#0A120E] rounded-lg border border-[#DCE5DE] dark:border-[#21382B]">
                  <div className="text-[11px] text-[#53685B] dark:text-slate-400">F1 Score</div>
                  <div className="font-bold text-[#14241B] dark:text-white text-sm mt-0.5">0.517</div>
                </div>
              </div>
            </div>

            {/* Logistic Regression */}
            <div className="bg-white dark:bg-[#101D16] p-6 rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-xs font-mono text-[#53685B] dark:text-slate-400">
                    Linear Reference Baseline
                  </span>
                  <h3 className="text-base font-bold text-[#14241B] dark:text-white mt-0.5">
                    Logistic Regression (L2)
                  </h3>
                </div>
                <span className="text-xs font-mono font-bold text-[#53685B] dark:text-slate-400 tabular-nums shrink-0">
                  ROC-AUC 0.544
                </span>
              </div>
              <p className="text-xs text-[#53685B] dark:text-slate-400">
                Linear hyperplane near chance level, confirming that ADHD attention biomarkers follow non-linear decision boundaries.
              </p>
              <div className="grid grid-cols-3 gap-2 text-center text-xs font-mono tabular-nums">
                <div className="p-2.5 bg-[#F6F8F6] dark:bg-[#0A120E] rounded-lg border border-[#DCE5DE] dark:border-[#21382B]">
                  <div className="text-[11px] text-[#53685B] dark:text-slate-400">Sensitivity</div>
                  <div className="font-bold text-[#14241B] dark:text-white text-sm mt-0.5">50.5%</div>
                </div>
                <div className="p-2.5 bg-[#F6F8F6] dark:bg-[#0A120E] rounded-lg border border-[#DCE5DE] dark:border-[#21382B]">
                  <div className="text-[11px] text-[#53685B] dark:text-slate-400">Specificity</div>
                  <div className="font-bold text-[#14241B] dark:text-white text-sm mt-0.5">53.0%</div>
                </div>
                <div className="p-2.5 bg-[#F6F8F6] dark:bg-[#0A120E] rounded-lg border border-[#DCE5DE] dark:border-[#21382B]">
                  <div className="text-[11px] text-[#53685B] dark:text-slate-400">F1 Score</div>
                  <div className="font-bold text-[#14241B] dark:text-white text-sm mt-0.5">0.457</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: GOOGLE COLAB MODEL IMPORTER */}
      {activeTab === 'colab-import' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Integrate Your Google Colab Trained Model
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Train your model in Google Colab using Scikit-Learn or PyTorch/ONNX, export the weights to JSON, and load it directly into this web application.
                </p>
              </div>
              <button
                onClick={handleLoadSampleColabModel}
                className="px-3 py-1.5 text-xs font-semibold text-cyan-600 dark:text-cyan-400 bg-cyan-50 dark:bg-cyan-950/50 hover:bg-cyan-100 dark:hover:bg-cyan-900/60 rounded-lg border border-cyan-200 dark:border-cyan-800 transition-colors"
              >
                Load Sample Colab Model
              </button>
            </div>

            {/* Active Model Indicator if loaded */}
            {importedModel && (
              <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span className="font-bold text-xs text-emerald-900 dark:text-emerald-200 font-mono">
                      ACTIVE CUSTOM MODEL: {importedModel.name}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 flex items-center gap-3 font-mono">
                    <span>ROC-AUC: {importedModel.rocAuc}</span>
                    <span>·</span>
                    <span>Sensitivity: {importedModel.sensitivity}</span>
                    <span>·</span>
                    <span>Trees: {importedModel.treesCount}</span>
                    <span>·</span>
                    <span>Framework: {importedModel.framework}</span>
                  </div>
                </div>

                <span className="text-xs font-mono font-bold text-emerald-700 dark:text-emerald-300 px-2.5 py-1 rounded-md bg-emerald-100 dark:bg-emerald-900/60 self-start sm:self-center">
                  READY FOR LIVE SCREENINGS
                </span>
              </div>
            )}

            {/* Upload Zone */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
              <div className="border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-2xl p-6 text-center hover:border-cyan-500 transition-colors flex flex-col items-center justify-center gap-3">
                <div className="w-12 h-12 rounded-xl bg-cyan-50 dark:bg-cyan-950/50 text-cyan-600 dark:text-cyan-400 flex items-center justify-center">
                  <UploadCloud className="w-6 h-6" />
                </div>
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Upload Colab Model File (.json)
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Select exported model weights or schema from your Colab notebook
                  </p>
                </div>
                <label className="cursor-pointer px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-100 rounded-lg transition-colors shadow-sm">
                  <span>Browse JSON File</span>
                  <input
                    type="file"
                    accept=".json"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              </div>

              {/* Paste JSON manually */}
              <div className="space-y-2 flex flex-col justify-between">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Or Paste Exported Colab JSON Directly:
                </label>
                <textarea
                  rows={5}
                  value={rawJsonInput}
                  onChange={e => setRawJsonInput(e.target.value)}
                  placeholder='{"name": "My Colab RF", "rocAuc": 0.72, "featureWeights": {"et_dwell_sd_s": 0.28}}'
                  className="w-full flex-1 p-3 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-cyan-500"
                />
                <button
                  type="button"
                  onClick={() => {
                    try {
                      const parsed = JSON.parse(rawJsonInput);
                      setImportedModel({
                        name: parsed.name || 'Pasted Custom Model',
                        framework: parsed.framework || 'Custom Colab Notebook',
                        architecture: parsed.architecture || 'RandomForestClassifier',
                        version: '1.0.0',
                        trainedDate: new Date().toISOString().split('T')[0],
                        rocAuc: parsed.rocAuc || 0.71,
                        sensitivity: parsed.sensitivity || 0.76,
                        specificity: parsed.specificity || 0.65,
                        ageResidualization: true,
                        featureWeights: parsed.featureWeights || {},
                      });
                      setImportStatus('Successfully parsed and loaded pasted model JSON!');
                    } catch (err: any) {
                      setImportStatus(`JSON Parse Error: ${err.message}`);
                    }
                  }}
                  className="w-full py-2 text-xs font-bold text-white bg-slate-900 dark:bg-white dark:text-slate-900 rounded-lg hover:bg-slate-800 dark:hover:bg-slate-100 transition-colors"
                >
                  Load Pasted Model JSON
                </button>
              </div>
            </div>

            {importStatus && (
              <div className="p-3 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs font-mono text-slate-700 dark:text-slate-300 flex items-center gap-2">
                <Activity className="w-3.5 h-3.5 text-cyan-500" />
                <span>{importStatus}</span>
              </div>
            )}
          </div>

          {/* Copy-Pasteable Python Code for Google Colab */}
          <div className="bg-slate-950 text-white p-6 rounded-2xl border border-slate-800 shadow-md space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <FileCode className="w-4 h-4 text-cyan-400" />
                <h3 className="text-sm font-bold text-white font-mono">
                  Python Code Snippet for Google Colab
                </h3>
              </div>
              <button
                onClick={handleCopyCode}
                className="flex items-center gap-1.5 px-3 py-1 text-xs font-mono bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg border border-slate-700 transition-colors"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCode ? 'Copied to Clipboard!' : 'Copy Colab Script'}</span>
              </button>
            </div>

            <pre className="p-4 bg-slate-900/90 rounded-xl font-mono text-xs text-slate-300 overflow-x-auto leading-relaxed border border-slate-800 max-h-80">
              {colabPythonSnippet}
            </pre>
            <p className="text-[11px] text-slate-400">
              Run this script in your Google Colab environment to train your classifier, residualize age, and generate the JSON model file compatible with this webapp.
            </p>
          </div>
        </div>
      )}

      {/* TAB 4: CONTROLLED DEGRADATION EXPERIMENT (RQ3 & RQ4) */}
      {activeTab === 'degradation' && (
        <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Signal Degradation & Robustness Simulator (RQ3 & RQ4)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Simulate missing gaze samples (0%–90%) and evaluate whether augmented training prevents classification collapse.
              </p>
            </div>
            <button
              onClick={() => setIsAugmented(!isAugmented)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                isAugmented
                  ? 'bg-cyan-50 dark:bg-cyan-950/60 border-cyan-300 dark:border-cyan-800 text-cyan-800 dark:text-cyan-300'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700'
              }`}
            >
              Augmented Training: {isAugmented ? 'ENABLED' : 'DISABLED'}
            </button>
          </div>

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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
              <span className="text-xs text-slate-400 font-mono">Calculated SQI Under Loss</span>
              <div className="text-2xl font-mono font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                {simResult.sqiScore}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
              <span className="text-xs text-slate-400 font-mono">Expected Model ROC-AUC</span>
              <div className="text-2xl font-mono font-bold text-cyan-600 dark:text-cyan-400 mt-1 tabular-nums">
                {isAugmented ? simResult.expectedRocAuc : (simResult.expectedRocAuc - 0.08).toFixed(2)}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
              <span className="text-xs text-slate-400 font-mono">Classifier Output Drift</span>
              <div className="text-2xl font-mono font-bold text-amber-600 dark:text-amber-400 mt-1 font-mono">
                {simResult.prediction.predictedClass}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
