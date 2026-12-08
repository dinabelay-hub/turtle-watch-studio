import { WearableResults } from './WearableResults';
import { WearableSummary } from '../services/wearable';
import React from 'react';
import { AssessmentSession } from '../types';
import {
  Brain,
  Download,
  ArrowRight,
  TrendingUp,
  TrendingDown,
  ShieldAlert,
  CheckCircle2,
  Activity,
} from 'lucide-react';

interface SessionSummaryModalProps {
  session: AssessmentSession;
  onClose: () => void;
  onGoToDashboard: () => void;
  userRole: 'participant' | 'researcher' | 'admin';
  hideParticipantScores?: boolean;
  isGuestSession?: boolean;
  wearableSummary?: WearableSummary | null;
  onSwitchToResearcher: () => void;
}

export const SessionSummaryModal: React.FC<SessionSummaryModalProps> = ({
  session,
  onClose,
  onGoToDashboard,
  userRole,
  hideParticipantScores = true,
  isGuestSession = false,
  wearableSummary,
  onSwitchToResearcher,
}) => {
  const { sqi, modelInference, behavioralMetrics } = session;
  const isBalladeerAligned = session.taskProtocol && session.taskProtocol !== 'video-testbed';

  const handleDownloadJSON = () => {
    const dataStr =
      'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(session, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `${session.id}_screening_record.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  // NFR-04 Privacy & Security: Participants see a warm completion confirmation, not clinical risk outputs
  if (userRole === 'participant' && hideParticipantScores) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0A120E]/80 backdrop-blur-sm">
        <div className="w-full max-w-lg bg-white dark:bg-[#101D16] rounded-3xl shadow-2xl border border-[#DCE5DE] dark:border-[#21382B] overflow-hidden text-center">
          <div className="bg-[#1E3E29] text-white px-8 py-8 flex flex-col items-center">
            <div className="w-16 h-16 rounded-2xl bg-[#3F7D35] flex items-center justify-center mb-4">
              <CheckCircle2 className="w-9 h-9 text-white" />
            </div>
            <h2 className="text-2xl font-bold tracking-tight">
              {isGuestSession ? 'Guest Session Complete!' : 'Assessment Complete!'}
            </h2>
            <p className="text-sm text-[#A7F3D0] mt-1.5">
              Thank you for completing the Turtle-Watch Studio attention session.
            </p>
          </div>

          <div className="p-7 space-y-5 max-h-[70vh] overflow-y-auto">
            <div className="p-4 rounded-2xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] grid grid-cols-2 gap-4 text-left">
              <div>
                <div className="text-xs text-[#53685B] dark:text-slate-400">Participant Mode</div>
                <div className="text-base font-mono font-bold text-[#14241B] dark:text-white mt-0.5">
                  {isGuestSession ? 'Guest (Not Saved)' : session.participantId}
                </div>
              </div>
              <div>
                <div className="text-xs text-[#53685B] dark:text-slate-400">Session Duration</div>
                <div className="text-base font-mono font-bold text-[#3F7D35] dark:text-[#34D399] mt-0.5">
                  {session.durationSeconds}s · {isGuestSession ? 'Temporary' : 'Saved'}
                </div>
              </div>
            </div>

            <p className="text-sm text-[#53685B] dark:text-slate-400 leading-relaxed">
              {isGuestSession
                ? 'Because you participated in Guest Mode, no personal or session data was stored in the Registry. Per NFR-04 privacy rules, clinical scores remain hidden.'
                : 'Your anonymous session has been saved securely under your Patient ID so your Clinician can track progress across visits. Per NFR-04 privacy rules, clinical scores are restricted to Clinician / Researcher view.'}
            </p>
            <WearableResults summary={wearableSummary} sessionId={session.id} guest={isGuestSession} />

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="w-full sm:w-auto px-6 py-3 text-sm font-bold text-white bg-[#3F7D35] hover:bg-[#295723] rounded-xl transition-colors"
              >
                Finish &amp; Return to Start
              </button>
              <button
                type="button"
                onClick={onSwitchToResearcher}
                className="w-full sm:w-auto px-5 py-3 text-sm font-semibold text-[#1E3E29] dark:text-[#A7F3D0] bg-[#F6F8F6] dark:bg-[#172A20] hover:bg-[#EBF2EC] dark:hover:bg-[#1F382B] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl transition-colors"
              >
                Switch to Clinician View
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0A120E]/80 backdrop-blur-sm overflow-y-auto">
      <div className="relative w-full max-w-4xl bg-white dark:bg-[#101D16] rounded-2xl shadow-2xl border border-[#DCE5DE] dark:border-[#21382B] overflow-hidden my-8">
        {/* Header */}
        <div className="bg-[#1E3E29] text-white p-6 border-b border-[#152E1E] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center text-[#A7F3D0] shrink-0">
              <Brain className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs font-mono text-[#A7F3D0]">
                {session.videoTitle} ·{' '}
                {session.evidenceCategory === 'incompatible_blocked'
                  ? 'INCOMPATIBLE RECORDING — PREDICTION BLOCKED'
                  : session.evidenceCategory === 'unvalidated_live_webcam'
                    ? 'UNVALIDATED LIVE WEBCAM (EXPLORATORY)'
                    : session.evidenceCategory === 'deployed_model_prediction'
                      ? 'DEPLOYED MODEL PREDICTION (BALLADEER-COMPATIBLE)'
                      : isBalladeerAligned
                        ? 'BALLADEER Feature-Aligned'
                        : 'Phase 1 Video Acquisition Testbed'}
              </div>
              <h2 className="text-lg font-bold text-white mt-0.5">
                Turtle-Watch Studio Quality Report &amp; Compatibility Audit
              </h2>
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="text-xs font-mono text-white/70">Session ID</div>
            <div className="text-sm font-mono font-bold text-white">{session.id}</div>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-6 max-h-[76vh] overflow-y-auto">
          {/* Key Signal Quality + RQ2 Fragmentation Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
              <span className="text-xs text-slate-500 dark:text-slate-400">Participant</span>
              <div className="text-lg font-bold font-mono text-slate-900 dark:text-white mt-1">
                {session.participantId}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                Age {session.participantAge} · {session.participantGender}
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
              <span className="text-xs text-slate-500 dark:text-slate-400">Signal Quality (SQI)</span>
              <div className="text-xl font-bold font-mono text-slate-900 dark:text-white mt-1 tabular-nums">
                {sqi.score}
              </div>
              <div
                className={`text-xs font-semibold mt-0.5 ${
                  sqi.rating === 'EXCELLENT'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : sqi.rating === 'ADEQUATE'
                      ? 'text-cyan-600 dark:text-cyan-400'
                      : 'text-amber-600'
                }`}
              >
                {sqi.rating} · {Math.round((session.validGazeSeconds / Math.max(1, session.durationSeconds)) * 100)}% Valid
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
              <span className="text-xs text-slate-500 dark:text-slate-400">Fragmentation (RQ2)</span>
              <div className="text-xl font-bold font-mono text-slate-900 dark:text-white mt-1 tabular-nums">
                {sqi.fragmentationRatePerMin ?? 0}
                <span className="text-xs font-normal text-slate-400 ml-1">/min</span>
              </div>
              <div
                className={`text-xs font-semibold mt-0.5 ${
                  sqi.fragmentationRisk === 'HIGH'
                    ? 'text-rose-600 dark:text-rose-400'
                    : sqi.fragmentationRisk === 'MODERATE'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {sqi.fragmentationRisk ?? 'LOW'} Split-Dwell Risk
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
              <span className="text-xs text-slate-500 dark:text-slate-400">Gaps & Duration</span>
              <div className="text-xl font-bold font-mono text-slate-900 dark:text-white mt-1 tabular-nums">
                {session.interruptionCount} gaps
              </div>
              <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {session.durationSeconds}s total · Max gap {session.longestGapSeconds.toFixed(1)}s
              </div>
            </div>
          </div>

          {/* BALLADEER Behavioral Performance Strip (Full Battery or Single Game) */}
          {behavioralMetrics && (
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <CheckCircle2 className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                  <span>
                    {behavioralMetrics.taskType === 'balladeer-battery'
                      ? 'Complete 2-Game Assessment (Attention Robots + Attention Slackline)'
                      : behavioralMetrics.taskType === 'attention-robots'
                        ? 'Attention Robots Behavioral Metrics (beh_rb_*)'
                        : 'Attention Slackline CPT Metrics (beh_sl_* & et_sl_*)'}
                  </span>
                </div>
                <span className="text-xs font-mono text-[#3F7D35] dark:text-[#34D399]">
                  {behavioralMetrics.taskType === 'balladeer-battery'
                    ? 'Complete 2-Game BALLADEER Feature Vector'
                    : 'BALLADEER Schema Match'}
                </span>
              </div>

              {behavioralMetrics.taskType === 'balladeer-battery' &&
              behavioralMetrics.robotsSummary &&
              behavioralMetrics.slacklineSummary ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
                  <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5">
                    <div className="font-sans font-semibold text-slate-900 dark:text-white">
                      Stage 1 · Attention Robots (et_* + beh_rb_*)
                    </div>
                    <div className="flex justify-between text-slate-500">
                      <span>Accuracy / Hits</span>
                      <span className="text-slate-900 dark:text-white tabular-nums">
                        {behavioralMetrics.robotsSummary.accuracyPct}% ({behavioralMetrics.robotsSummary.hits} hits)
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-500">
                      <span>Commissions / Omissions</span>
                      <span className="text-slate-900 dark:text-white tabular-nums">
                        {behavioralMetrics.robotsSummary.commissions} / {behavioralMetrics.robotsSummary.omissions}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-500">
                      <span>Pacing SD (beh_rb_speed_sd)</span>
                      <span className="text-cyan-600 dark:text-cyan-400 tabular-nums">
                        {behavioralMetrics.robotsSummary.speedSdSeconds}s
                      </span>
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5">
                    <div className="font-sans font-semibold text-slate-900 dark:text-white">
                      Stage 2 · Attention Slackline (et_sl_* + beh_sl_*)
                    </div>
                    <div className="flex justify-between text-slate-500">
                      <span>Accuracy / Hits</span>
                      <span className="text-slate-900 dark:text-white tabular-nums">
                        {behavioralMetrics.slacklineSummary.accuracyPct}% ({behavioralMetrics.slacklineSummary.hits} hits)
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-500">
                      <span>Mean RT / RT SD</span>
                      <span className="text-slate-900 dark:text-white tabular-nums">
                        {behavioralMetrics.slacklineSummary.rtMeanMs}ms / {behavioralMetrics.slacklineSummary.rtSdMs}ms
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-500">
                      <span>Flag ROI Focus (et_sl_focus_ratio)</span>
                      <span className="text-cyan-600 dark:text-cyan-400 tabular-nums">
                        {Math.round(behavioralMetrics.slacklineSummary.focusRatio * 100)}%
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono">
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-400">Accuracy</div>
                    <div className="text-base font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {behavioralMetrics.accuracyPct ?? 0}%
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-400">Hits</div>
                    <div className="text-base font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
                      {behavioralMetrics.hits ?? 0}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-400">Commissions</div>
                    <div className="text-base font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
                      {behavioralMetrics.commissions ?? 0}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-400">Omissions</div>
                    <div className="text-base font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {behavioralMetrics.omissions ?? 0}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-400">
                      {behavioralMetrics.taskType === 'attention-robots'
                        ? 'Pacing SD'
                        : 'Flag ROI Focus'}
                    </div>
                    <div className="text-base font-bold text-cyan-600 dark:text-cyan-400 tabular-nums mt-0.5">
                      {behavioralMetrics.taskType === 'attention-robots'
                        ? `${behavioralMetrics.speedSdSeconds ?? 0}s`
                        : `${Math.round((behavioralMetrics.focusRatio ?? 0) * 100)}%`}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Stage 4: Original 60 Hz Research SQI vs Live Webcam Adaptation Disclosure */}
          {session.qualityReport && (
            <div className="p-4 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-bold text-[#1E3E29] dark:text-[#A7F3D0]">
                  SIGNAL QUALITY PROVENANCE ·{' '}
                  {session.qualityReport.mode === 'balladeer_original_60hz'
                    ? 'ORIGINAL 60 Hz BALLADEER CONFIGURATION'
                    : 'LIVE WEBCAM ADAPTATION (UNVALIDATED)'}
                </span>
                <span className="font-mono text-[11px] text-[#53685B] dark:text-slate-400">
                  Measured {session.qualityReport.effective_sampling_hz.toFixed(1)} Hz · Gap cutoff{' '}
                  {session.qualityReport.interruption_threshold_s.toFixed(2)}s
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono text-[11px]">
                <div className="p-2.5 rounded-lg bg-white dark:bg-[#101D16] border border-[#DCE5DE] dark:border-[#21382B]">
                  <div className="text-[#53685B] dark:text-slate-400">
                    Original Research SQI (60 Hz / 0.10s gap / 279s nominal)
                  </div>
                  <div className="font-bold text-[#14241B] dark:text-white mt-0.5 tabular-nums">
                    SQI {session.qualityReport.original_research_sqi.q_SQI?.toFixed(3) ?? '—'} · valid{' '}
                    {((session.qualityReport.original_research_sqi.q_valid_ratio ?? 0) * 100).toFixed(1)}% · gaps{' '}
                    {Math.round(session.qualityReport.original_research_sqi.q_n_gaps ?? 0)}
                  </div>
                </div>
                {session.qualityReport.webcam_adapted_sqi && (
                  <div className="p-2.5 rounded-lg bg-white dark:bg-[#101D16] border border-amber-300 dark:border-amber-800/70">
                    <div className="text-amber-700 dark:text-amber-400">
                      Webcam-Adapted SQI ({session.qualityReport.effective_sampling_hz.toFixed(1)} Hz /{' '}
                      {session.qualityReport.interruption_threshold_s.toFixed(2)}s gap)
                    </div>
                    <div className="font-bold text-[#14241B] dark:text-white mt-0.5 tabular-nums">
                      SQI {session.qualityReport.webcam_adapted_sqi.q_SQI?.toFixed(3) ?? '—'} · valid{' '}
                      {((session.qualityReport.webcam_adapted_sqi.q_valid_ratio ?? 0) * 100).toFixed(1)}% · gaps{' '}
                      {Math.round(session.qualityReport.webcam_adapted_sqi.q_n_gaps ?? 0)}
                    </div>
                  </div>
                )}
              </div>
              <p className="text-[11px] text-[#53685B] dark:text-slate-400 leading-relaxed">
                {session.qualityReport.adaptation_note}
              </p>
            </div>
          )}

          {/* Explicit Compatibility Warning / Blocked Prediction Card */}
          {!modelInference && session.compatibilityReport && !session.compatibilityReport.compatible && (
            <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border-2 border-amber-300 dark:border-amber-800 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-900 dark:text-amber-200 space-y-2 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono font-bold uppercase">
                    Unsupported Prediction Blocked — Recording Incompatible With Fitted Model
                  </div>
                  <span className="font-mono text-[11px] tabular-nums">
                    Feature coverage: {session.compatibilityReport.present_feature_count}/
                    {session.compatibilityReport.required_feature_count} (
                    {Math.round(session.compatibilityReport.feature_coverage_ratio * 100)}%)
                  </span>
                </div>
                <ul className="list-disc pl-4 space-y-1 leading-relaxed">
                  {session.compatibilityReport.blocking_reasons.map((reason, idx) => (
                    <li key={idx}>{reason}</li>
                  ))}
                </ul>
                <p className="text-[11px] opacity-90">
                  Missing features were not approximated or silently zero-filled. Raw gaze telemetry, SQI, and extracted behavioral logs were preserved. To evaluate deployed models on a fully compatible 70-feature profile, open <strong>Research Demonstration Mode</strong> inside the ML &amp; What-If Lab.
                </p>
              </div>
            </div>
          )}

          {/* Explicit Unavailability Notice when Python ML Service was unreachable */}
          {!modelInference &&
            session.inferenceError &&
            (!session.compatibilityReport || session.compatibilityReport.compatible) && (
              <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 flex items-start gap-3">
                <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-900 dark:text-amber-200 space-y-1">
                  <div className="font-mono font-bold uppercase">
                    ML Inference Unavailable — No Simulated Prediction Substituted
                  </div>
                  <p className="leading-relaxed">{session.inferenceError}</p>
                  <p className="text-[11px] opacity-90">
                    Raw session telemetry, SQI, and extracted features were preserved accurately.
                  </p>
                </div>
              </div>
            )}

          {/* Dual Best-Model Evaluation (Random Forest Combined + XGBoost Behaviour per Dr. Abi) */}
          {modelInference && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                  <Activity className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                  <span>
                    {modelInference.secondaryModel
                      ? 'Side-by-Side Best Models (ENPR 401 Chapter 4.3)'
                      : 'Exploratory Gaze-Only Inference (Phase 1 Video Testbed)'}
                  </span>
                </div>
                <span className="text-xs font-mono text-slate-500">
                  Threshold {(modelInference.threshold ?? 0.41).toFixed(2)} · Fitted AgeAdjust Pipeline
                </span>
              </div>

              <div
                className={`grid grid-cols-1 ${
                  modelInference.secondaryModel ? 'md:grid-cols-2' : ''
                } gap-4`}
              >
                {/* Primary: Fitted Pipeline Model A */}
                <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div>
                    <div className="text-xs font-mono text-cyan-600 dark:text-cyan-400">
                      Model A · {modelInference.modelUsed}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
                      {modelInference.shapOutputScale
                        ? `SHAP scale: ${modelInference.shapOutputScale}${modelInference.shapBaseValue !== undefined ? ` · base ${modelInference.shapBaseValue.toFixed(3)}` : ''}`
                        : 'BALLADEER CV: Bal. Acc 0.667 · ROC-AUC 0.697'}
                      {(modelInference.missingFeaturesImputedCount ?? 0) > 0
                        ? ` · ${modelInference.missingFeaturesImputedCount} imputed`
                        : ''}
                    </div>
                  </div>

                  <div className="flex items-baseline justify-between gap-3 pt-1">
                    <span
                      className={`text-xl font-bold font-mono ${
                        modelInference.predictedClass === 'ADHD'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {modelInference.predictedClass === 'ADHD'
                        ? 'ADHD-Related Pattern'
                        : 'Typical / Control'}
                    </span>
                    <span className="text-sm font-mono font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                      {modelInference.scoreType === 'decision_function'
                        ? `Score ${(modelInference.score ?? 0).toFixed(3)}`
                        : `P = ${(modelInference.probabilityADHD * 100).toFixed(1)}%`}
                    </span>
                  </div>

                  <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-700/60">
                    {modelInference.shapTopContributions.slice(0, 4).map((c, idx) => (
                      <div key={idx} className="flex items-center justify-between text-xs">
                        <span className="text-slate-700 dark:text-slate-300 truncate pr-2 font-mono">
                          {c.feature}
                        </span>
                        <span
                          className={`font-mono font-semibold shrink-0 flex items-center gap-1 tabular-nums ${
                            c.direction === 'ADHD'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {c.direction === 'ADHD' ? (
                            <TrendingUp className="w-3 h-3" />
                          ) : (
                            <TrendingDown className="w-3 h-3" />
                          )}
                          {c.impact >= 0 ? `+${c.impact.toFixed(3)}` : c.impact.toFixed(3)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Companion: XGBoost (Behaviour, Age-Adjusted) */}
                {modelInference.secondaryModel && (
                  <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-3">
                    <div>
                      <div className="text-xs font-mono text-indigo-600 dark:text-indigo-400">
                        Model B · {modelInference.secondaryModel.modelName}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
                        {modelInference.secondaryModel.shapOutputScale
                          ? `SHAP scale: ${modelInference.secondaryModel.shapOutputScale}${modelInference.secondaryModel.shapBaseValue !== undefined ? ` · base ${modelInference.secondaryModel.shapBaseValue.toFixed(3)}` : ''}`
                          : modelInference.secondaryModel.benchmarkSummary}
                      </div>
                    </div>

                    <div className="flex items-baseline justify-between gap-3 pt-1">
                      <span
                        className={`text-xl font-bold font-mono ${
                          modelInference.secondaryModel.predictedClass === 'ADHD'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {modelInference.secondaryModel.predictedClass === 'ADHD'
                          ? 'ADHD-Related Pattern'
                          : 'Typical / Control'}
                      </span>
                      <span className="text-sm font-mono font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                        P = {(modelInference.secondaryModel.probabilityADHD * 100).toFixed(1)}%
                      </span>
                    </div>

                    <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-700/60">
                      {modelInference.secondaryModel.shapTopContributions.slice(0, 4).map((c, idx) => (
                        <div key={idx} className="flex items-center justify-between text-xs">
                          <span className="text-slate-700 dark:text-slate-300 truncate pr-2 font-mono">
                            {c.feature}
                          </span>
                          <span
                            className={`font-mono font-semibold shrink-0 flex items-center gap-1 tabular-nums ${
                              c.direction === 'ADHD'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {c.direction === 'ADHD' ? (
                              <TrendingUp className="w-3 h-3" />
                            ) : (
                              <TrendingDown className="w-3 h-3" />
                            )}
                            {c.impact >= 0 ? `+${c.impact.toFixed(3)}` : c.impact.toFixed(3)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
          <WearableResults summary={wearableSummary} sessionId={session.id} guest={isGuestSession} />

          {/* Methodological & Research-Only Disclaimer */}
          <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed space-y-1">
              <div>
                <strong>Academic Demonstration Prototype (University of Dubai, ENPR 401):</strong>{' '}
                Not a clinical diagnostic instrument.
              </div>
              <div className="text-[11px] opacity-90">
                {isBalladeerAligned
                  ? 'Hardware Acquisition Disclosure: Browser webcam eye-tracking (~15–30 Hz MediaPipe/WebGazer) is NOT empirically validated as equivalent to the original 60 Hz Tobii eye-tracking hardware used to train the BALLADEER models. Live webcam predictions are strictly exploratory.'
                  : 'Phase 1 Video Testbed Note: Passive video viewing tests full-screen calibration, SQI, and tracking fragmentation; switch to the full 2-Game Assessment (Robots + Slackline) or Research Demonstration Mode for complete BALLADEER alignment.'}
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-6 bg-[#F6F8F6] dark:bg-[#0A120E]/80 border-t border-[#DCE5DE] dark:border-[#21382B] flex flex-wrap items-center justify-between gap-4">
          <button
            onClick={handleDownloadJSON}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1E3E29] dark:text-slate-200 hover:bg-white dark:hover:bg-[#172A20] bg-white dark:bg-[#101D16] border border-[#DCE5DE] dark:border-[#21382B] rounded-lg transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>Download Session JSON</span>
          </button>

          <div className="flex items-center gap-3">
            <button
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#53685B] dark:text-slate-400 hover:text-[#14241B] dark:hover:text-white transition-colors"
            >
              Close
            </button>
            <button
              onClick={onGoToDashboard}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#3F7D35] hover:bg-[#295723] rounded-lg transition-colors"
            >
              <span>Open Research Dashboard</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
