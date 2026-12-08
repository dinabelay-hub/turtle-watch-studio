import { WearableResults } from './WearableResults';
import React, { useState } from 'react';
import { AssessmentSession } from '../types';
import {
  X,
  Brain,
  Download,
  Eye,
  Calendar,
  User,
  Clock,
  Activity,
  Layers,
  TrendingUp,
  TrendingDown,
  Video,
} from 'lucide-react';

interface SessionDetailDrawerProps {
  session: AssessmentSession | null;
  onClose: () => void;
}

export const SessionDetailDrawer: React.FC<SessionDetailDrawerProps> = ({ session, onClose }) => {
  const [activeTab, setActiveTab] = useState<'replay' | 'features' | 'shap' | 'interruptions' | 'wearable'>('replay');
  const [replayTime, setReplayTime] = useState<number>(10);
  const [showReplayHeatmap, setShowReplayHeatmap] = useState<boolean>(true);
  const [showReplayScanpath, setShowReplayScanpath] = useState<boolean>(true);
  const replayCanvasRef = React.useRef<HTMLCanvasElement>(null);

  const handleDownload = () => {
    if (!session) return;
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(session, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `${session.id}_${session.participantId}_gaze_record.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  // Derive points from gazePointsSummary or generate deterministic trajectory for replay
  const points = React.useMemo(() => {
    if (!session) return [];
    if (session.gazePointsSummary && session.gazePointsSummary.length > 5) {
      return session.gazePointsSummary;
    }
    // Synthesize structured fixation sequence matching session features
    const pts = [];
    const count = 60;
    const rowSd = session.extractedFeatures?.et_row_sd || 1.2;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 6;
      const x = Math.max(0.1, Math.min(0.9, 0.5 + Math.sin(angle) * 0.35 + (Math.sin(i * 1.7) * 0.1)));
      const y = Math.max(0.15, Math.min(0.85, 0.45 + (Math.cos(angle * 0.7) * 0.25 * (rowSd / 1.5))));
      pts.push({ t: i * 2000, x, y, valid: true });
    }
    return pts;
  }, [session]);

  const currentReplayPoint = React.useMemo(() => {
    if (!session || points.length === 0) return { x: 0.5, y: 0.5 };
    const frac = session.durationSeconds > 0 ? replayTime / session.durationSeconds : 0.5;
    const idx = Math.min(points.length - 1, Math.floor(frac * points.length));
    return points[idx] || { x: 0.5, y: 0.5 };
  }, [points, replayTime, session]);

  // Render Heatmap & Scanpath on Replay Canvas
  React.useEffect(() => {
    if (!session) return;
    const canvas = replayCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (showReplayHeatmap) {
      points.forEach(p => {
        const rad = 40;
        const grad = ctx.createRadialGradient(p.x * w, p.y * h, 0, p.x * w, p.y * h, rad);
        grad.addColorStop(0, 'rgba(239, 68, 68, 0.35)');
        grad.addColorStop(0.4, 'rgba(245, 158, 11, 0.2)');
        grad.addColorStop(0.8, 'rgba(16, 185, 129, 0.1)');
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, rad, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    if (showReplayScanpath && points.length > 1) {
      ctx.lineWidth = 2;
      for (let i = 1; i < points.length; i++) {
        const p1 = points[i - 1];
        const p2 = points[i];
        ctx.strokeStyle = 'rgba(6, 182, 212, 0.45)';
        ctx.beginPath();
        ctx.moveTo(p1.x * w, p1.y * h);
        ctx.lineTo(p2.x * w, p2.y * h);
        ctx.stroke();
      }

      // Draw fixation bubbles
      points.filter((_, i) => i % 4 === 0).forEach((p, idx) => {
        ctx.fillStyle = 'rgba(6, 182, 212, 0.4)';
        ctx.strokeStyle = '#06B6D4';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 8px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(idx + 1), p.x * w, p.y * h);
      });
    }
  }, [session, points, showReplayHeatmap, showReplayScanpath, activeTab]);

  if (!session) return null;

  const { sqi, extractedFeatures, modelInference, interruptions } = session;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-end bg-slate-950/60 backdrop-blur-xs">
      <div className="w-full max-w-2xl h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col justify-between overflow-hidden">
        {/* Header */}
        <div className="p-6 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
              <Eye className="w-5 h-5 text-cyan-600 dark:text-cyan-400" />
            </div>
            <div>
              <div className="text-xs uppercase font-mono tracking-wider text-slate-400">
                Session Inspection
              </div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white font-mono">
                {session.id}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleDownload}
              title="Download JSON record"
              className="p-2 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Download className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              className="p-2 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-slate-200 dark:border-slate-800 px-6 gap-6 text-xs font-medium">
          {[
            { id: 'replay', label: 'Video & Gaze Replay' },
            { id: 'features', label: 'Extracted Features' },
            { id: 'shap', label: 'SHAP Explainability' },
            { id: 'interruptions', label: `Interruptions (${interruptions.length})` },
            { id:'wearable',label:'Wearable' },
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`py-3 border-b-2 transition-colors ${
                activeTab === tab.id
                  ? 'border-slate-900 dark:border-white text-slate-900 dark:text-white font-semibold'
                  : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Tab Content Area */}
        <div className="flex-1 p-6 overflow-y-auto space-y-6">
          {/* Metadata & Evidence Provenance strip */}
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400 pb-2 border-b border-slate-100 dark:border-slate-800">
            <span className="flex items-center gap-1 font-mono">
              <User className="w-3.5 h-3.5" />
              {session.participantId} (Age {session.participantAge}, {session.participantGender})
            </span>
            <span>·</span>
            <span className="flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              {session.validGazeSeconds.toFixed(1)}s Valid ({session.durationSeconds}s Total)
            </span>
            <span>·</span>
            <span className="flex items-center gap-1 font-mono">
              <Activity className="w-3.5 h-3.5 text-cyan-500" />
              SQI: {sqi.score} ({sqi.rating})
            </span>
            {session.evidenceCategory && (
              <>
                <span>·</span>
                <span className="font-mono font-semibold text-amber-700 dark:text-amber-400 uppercase text-[11px]">
                  {session.evidenceCategory.replace(/_/g, ' ')}
                </span>
              </>
            )}
          </div>

          {session.qualityReport && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 text-[11px] font-mono space-y-1">
              <div className="font-bold text-slate-800 dark:text-slate-200">
                Quality Mode: {session.qualityReport.mode} ({session.qualityReport.effective_sampling_hz.toFixed(1)} Hz · gap cutoff {session.qualityReport.interruption_threshold_s.toFixed(2)}s)
              </div>
              <div className="text-slate-600 dark:text-slate-400">
                Original 60 Hz SQI: {session.qualityReport.original_research_sqi.q_SQI?.toFixed(3) ?? '—'}
                {session.qualityReport.webcam_adapted_sqi
                  ? ` · Webcam-Adapted SQI: ${session.qualityReport.webcam_adapted_sqi.q_SQI?.toFixed(3) ?? '—'}`
                  : ''}
              </div>
              <div className="font-sans text-slate-500 dark:text-slate-400">
                {session.qualityReport.adaptation_note}
              </div>
            </div>
          )}

          {/* TAB 1: Video & Gaze Replay */}
          {activeTab === 'replay' && (
            <div className="space-y-4">
              {/* Visual Toggles for Replay Canvas */}
              <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-800/60 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Visualization Layers:
                </span>
                <div className="flex items-center gap-1.5 font-mono">
                  <button
                    onClick={() => setShowReplayHeatmap(!showReplayHeatmap)}
                    className={`px-2.5 py-1 rounded-md transition-colors ${
                      showReplayHeatmap
                        ? 'bg-amber-600 text-white font-bold'
                        : 'bg-white dark:bg-slate-700 text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    🔥 Heatmap {showReplayHeatmap ? 'ON' : 'OFF'}
                  </button>
                  <button
                    onClick={() => setShowReplayScanpath(!showReplayScanpath)}
                    className={`px-2.5 py-1 rounded-md transition-colors ${
                      showReplayScanpath
                        ? 'bg-cyan-600 text-white font-bold'
                        : 'bg-white dark:bg-slate-700 text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    ✏️ Scanpath {showReplayScanpath ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>

              <div className="relative aspect-video w-full bg-slate-950 rounded-xl overflow-hidden border border-slate-800">
                {session.taskProtocol && session.taskProtocol !== 'video-testbed' ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-slate-950">
                    <div className="grid grid-cols-14 grid-rows-6 gap-1 w-full h-full opacity-20 pointer-events-none">
                      {Array.from({ length: 84 }).map((_, i) => (
                        <div key={i} className="border border-cyan-500/40 rounded-xs" />
                      ))}
                    </div>
                    <div className="absolute top-3 left-3 text-[11px] font-mono text-cyan-400 bg-slate-900/90 px-2.5 py-1 rounded border border-slate-800">
                      {session.videoTitle} · ROI Coordinate Plane
                    </div>
                  </div>
                ) : (
                  <iframe
                    title="Session Video Replay"
                    className="w-full h-full pointer-events-none"
                    src={`https://www.youtube-nocookie.com/embed/${session.videoId}?enablejsapi=1&origin=${window.location.origin}`}
                    allow="accelerometer; autoplay; encrypted-media; gyroscope"
                  />
                )}

                {/* Interactive Gaze Replay Canvas */}
                <canvas
                  ref={replayCanvasRef}
                  width={640}
                  height={360}
                  className="absolute inset-0 w-full h-full pointer-events-none z-10"
                />

                {/* Simulated Gaze Crosshair at Current Replay Time */}
                <div
                  className="absolute pointer-events-none transition-all duration-200 z-20"
                  style={{
                    left: `${currentReplayPoint.x * 100}%`,
                    top: `${currentReplayPoint.y * 100}%`,
                    transform: 'translate(-50%, -50%)',
                  }}
                >
                  <div className="w-9 h-9 rounded-full border-2 border-cyan-400 bg-cyan-400/20 flex items-center justify-center shadow-lg">
                    <div className="w-2.5 h-2.5 rounded-full bg-cyan-400" />
                  </div>
                </div>
              </div>

              {/* Scrubber */}
              <div className="space-y-1.5 bg-slate-50 dark:bg-slate-800/40 p-4 rounded-xl border border-slate-100 dark:border-slate-800">
                <div className="flex justify-between text-xs text-slate-500 font-mono">
                  <span>Replay Timeline: T+{replayTime}s</span>
                  <span>{session.durationSeconds}s</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max={session.durationSeconds}
                  value={replayTime}
                  onChange={e => setReplayTime(Number(e.target.value))}
                  className="w-full accent-cyan-600"
                />
              </div>

              {/* Signal Quality & RQ2 Fragmentation Subterms */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center text-xs">
                <div className="p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-100 dark:border-slate-800">
                  <div className="text-slate-400 font-mono text-[10px]">1 - R_loss</div>
                  <div className="text-base font-bold font-mono text-slate-900 dark:text-white mt-0.5 tabular-nums">
                    {(1 - sqi.rLoss).toFixed(2)}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-100 dark:border-slate-800">
                  <div className="text-slate-400 font-mono text-[10px]">C_valid</div>
                  <div className="text-base font-bold font-mono text-slate-900 dark:text-white mt-0.5 tabular-nums">
                    {sqi.cValid.toFixed(2)}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-100 dark:border-slate-800">
                  <div className="text-slate-400 font-mono text-[10px]">S_stability</div>
                  <div className="text-base font-bold font-mono text-slate-900 dark:text-white mt-0.5 tabular-nums">
                    {sqi.sStability.toFixed(2)}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-100 dark:border-slate-800">
                  <div className="text-slate-400 font-mono text-[10px]">Fragmentation</div>
                  <div className="text-base font-bold font-mono text-amber-600 dark:text-amber-400 mt-0.5 tabular-nums">
                    {sqi.fragmentationRatePerMin ?? 0}/m
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: Extracted Features */}
          {activeTab === 'features' && (
            <div className="space-y-4 text-xs">
              <div className="bg-slate-50 dark:bg-slate-800/40 p-4 rounded-xl border border-slate-100 dark:border-slate-800 space-y-3">
                <h3 className="font-semibold text-slate-900 dark:text-white font-mono uppercase tracking-wider text-[11px]">
                  Gaze Dwell Statistics (Table 4.7)
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex justify-between py-1 border-b border-slate-200 dark:border-slate-700">
                    <span className="text-slate-500">et_dwell_mean_s:</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{extractedFeatures.et_dwell_mean_s}s</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-200 dark:border-slate-700">
                    <span className="text-slate-500">et_dwell_sd_s:</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{extractedFeatures.et_dwell_sd_s}s</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-200 dark:border-slate-700">
                    <span className="text-slate-500">et_dwell_cv:</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{extractedFeatures.et_dwell_cv}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-200 dark:border-slate-700">
                    <span className="text-slate-500">et_dwell_max_s:</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{extractedFeatures.et_dwell_max_s}s</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-200 dark:border-slate-700">
                    <span className="text-slate-500">short_dwell_ratio:</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{extractedFeatures.short_dwell_ratio}</span>
                  </div>
                </div>
              </div>

              <div className="bg-slate-50 dark:bg-slate-800/40 p-4 rounded-xl border border-slate-100 dark:border-slate-800 space-y-3">
                <h3 className="font-semibold text-slate-900 dark:text-white font-mono uppercase tracking-wider text-[11px]">
                  Exploration & Transitions
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex justify-between py-1 border-b border-slate-200 dark:border-slate-700">
                    <span className="text-slate-500">et_row_sd:</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{extractedFeatures.et_row_sd}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-200 dark:border-slate-700">
                    <span className="text-slate-500">spatial_entropy:</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{extractedFeatures.spatial_entropy}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-200 dark:border-slate-700">
                    <span className="text-slate-500">et_trans_dist_mean:</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{extractedFeatures.et_trans_dist_mean}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-200 dark:border-slate-700">
                    <span className="text-slate-500">et_dwell_rate_change:</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{extractedFeatures.et_dwell_rate_change}</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: SHAP Explainability */}
          {activeTab === 'shap' && (
            <div className="space-y-4">
              {modelInference ? (
                <>
                  <div className="p-4 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-100 dark:border-slate-800 space-y-2 text-xs">
                    <div className="flex justify-between items-center gap-2">
                      <div>
                        <span className="text-slate-400 font-mono text-[11px]">
                          {modelInference.modelUsed}
                        </span>
                        <div className="text-base font-bold font-mono text-slate-900 dark:text-white mt-0.5">
                          {modelInference.predictedClass} ({Math.round(modelInference.confidence * 100)}% Confidence)
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-400 font-mono text-[11px]">
                          {modelInference.scoreType === 'decision_function'
                            ? 'Decision Score:'
                            : 'Posterior ADHD Probability:'}
                        </span>
                        <div className="text-base font-bold font-mono text-cyan-600 dark:text-cyan-400 mt-0.5 tabular-nums">
                          {modelInference.scoreType === 'decision_function'
                            ? (modelInference.score ?? 0).toFixed(3)
                            : `${(modelInference.probabilityADHD * 100).toFixed(1)}%`}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 border-t border-slate-200/70 dark:border-slate-700/60 text-[11px] font-mono text-slate-500">
                      <span>Cutoff: {(modelInference.threshold ?? 0.41).toFixed(2)}</span>
                      {modelInference.shapOutputScale && (
                        <span>· Scale: {modelInference.shapOutputScale}</span>
                      )}
                      {modelInference.shapBaseValue !== undefined && (
                        <span>· Base: {modelInference.shapBaseValue.toFixed(4)}</span>
                      )}
                      {modelInference.shapAdditivityError !== undefined && (
                        <span>· Additivity err: {modelInference.shapAdditivityError.toExponential(1)}</span>
                      )}
                      {(modelInference.missingFeaturesImputedCount ?? 0) > 0 && (
                        <span>· Imputed cols: {modelInference.missingFeaturesImputedCount}</span>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2 text-xs">
                    <div className="font-semibold text-slate-700 dark:text-slate-300">
                      Feature Attributions (SHAP Waterfall)
                    </div>
                    {modelInference.shapTopContributions.length > 0 ? (
                      modelInference.shapTopContributions.map((c, i) => (
                        <div
                          key={i}
                          className="flex items-center justify-between p-3 bg-white dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700"
                        >
                          <div className="min-w-0 pr-2">
                            <span className="font-medium font-mono text-slate-900 dark:text-white">
                              {c.feature}
                            </span>
                            <span className="text-slate-400 ml-2 font-mono text-[11px]">
                              (Val: {Number.isFinite(c.value) ? Number(c.value).toFixed(3) : c.value})
                            </span>
                          </div>
                          <span
                            className={`font-mono font-semibold shrink-0 tabular-nums ${
                              c.direction === 'ADHD'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {c.impact >= 0 ? `+${c.impact.toFixed(4)}` : c.impact.toFixed(4)}
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 text-slate-500">
                        {modelInference.explanationNote ||
                          'No SHAP contributions available for this model.'}
                      </div>
                    )}
                  </div>
                </>
              ) : session.compatibilityReport && !session.compatibilityReport.compatible ? (
                <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-2">
                  <div className="font-mono font-bold uppercase">
                    Unsupported Prediction Blocked — Incompatible Recording (
                    {session.compatibilityReport.present_feature_count}/
                    {session.compatibilityReport.required_feature_count} features)
                  </div>
                  <ul className="list-disc pl-4 space-y-1">
                    {session.compatibilityReport.blocking_reasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              ) : session.inferenceError ? (
                <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                  <div className="font-mono font-bold uppercase">
                    ML Inference Unavailable — No Prediction Fabricated
                  </div>
                  <p>{session.inferenceError}</p>
                </div>
              ) : (
                <div className="text-xs text-slate-400">No ML inference recorded for this session.</div>
              )}
            </div>
          )}

          {/* TAB 4: Tracking Interruptions Log */}
          {activeTab === 'wearable' && <WearableResults sessionId={session.id} />}
          {activeTab === 'interruptions' && (
            <div className="space-y-3">
              <div className="text-xs text-slate-500">
                Log of tracking loss events exceeding 0.10s (Table 4.6).
              </div>
              {interruptions.length === 0 ? (
                <div className="text-xs text-slate-400 italic py-4">
                  Zero tracking interruptions detected in this session.
                </div>
              ) : (
                <div className="space-y-2">
                  {interruptions.map((item, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-100 dark:border-slate-800 text-xs"
                    >
                      <div className="space-y-0.5">
                        <span className="font-mono font-bold text-slate-900 dark:text-white">
                          Gap #{idx + 1}: T+{item.start}s – T+{item.end}s
                        </span>
                        <div className="text-[11px] text-slate-500">{item.reason}</div>
                      </div>
                      <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                        {item.duration}s
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-white dark:text-slate-900 rounded-lg hover:bg-slate-800 dark:hover:bg-slate-100 transition-colors"
          >
            Close Details
          </button>
        </div>
      </div>
    </div>
  );
};
