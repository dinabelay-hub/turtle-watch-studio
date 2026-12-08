import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  GazePoint,
  InterruptionEvent,
  SignalQualityIndex,
  BehavioralTaskMetrics,
  SlacklineEventRecord,
} from '../types';
import { calculateSQI } from '../services/featureExtractor';
import {
  Eye,
  Flame,
  CheckCircle2,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  BarChart3,
  X,
  Play,
  MousePointer,
  Activity,
} from 'lucide-react';

interface AttentionSlacklineTaskProps {
  participantId: string;
  participantAge: number;
  currentGaze: GazePoint | null;
  isSimulated: boolean;
  onToggleSimulated: (sim: boolean) => void;
  onSimulateMouseMove?: (x: number, y: number) => void;
  onRecordingStart?: () => void;
  hardwareStatus?: string;
  onFinishSession: (data: {
    gazePoints: GazePoint[];
    interruptions: InterruptionEvent[];
    durationSeconds: number;
    validGazeSeconds: number;
    sqi: SignalQualityIndex;
    behavioralMetrics: BehavioralTaskMetrics;
    nominalDurationSeconds?: number;
    abbreviatedDemo?: boolean;
  }) => void;
  onAbort: () => void;
  batteryStage?: {
    current: number;
    total: number;
    finishLabel?: string;
  };
}

interface FlagDesign {
  id: string;
  label: string;
  bg: string;
  accent: string;
  emblem: 'diamond' | 'stripe' | 'cross' | 'chevron' | 'circle';
}

const FLAG_CATALOG: FlagDesign[] = [
  { id: 'cyan-diamond', label: 'Cyan Diamond', bg: '#0E7490', accent: '#E0F2FE', emblem: 'diamond' },
  { id: 'amber-chevron', label: 'Amber Chevron', bg: '#B45309', accent: '#FEF3C7', emblem: 'chevron' },
  { id: 'emerald-cross', label: 'Emerald Cross', bg: '#047857', accent: '#D1FAE5', emblem: 'cross' },
  { id: 'rose-stripe', label: 'Crimson Stripe', bg: '#BE123C', accent: '#FFE4E6', emblem: 'stripe' },
  { id: 'indigo-circle', label: 'Indigo Disc', bg: '#3730A3', accent: '#E0E7FF', emblem: 'circle' },
];

const FlagGraphic: React.FC<{ flag: FlagDesign; width?: number; height?: number }> = ({
  flag,
  width = 160,
  height = 104,
}) => (
  <svg
    width={width}
    height={height}
    viewBox="0 0 160 104"
    className="rounded-lg border border-white/20 shadow-md select-none"
    aria-label={flag.label}
  >
    <rect x="0" y="0" width="160" height="104" fill={flag.bg} />
    {flag.emblem === 'diamond' && (
      <polygon points="80,14 124,52 80,90 36,52" fill={flag.accent} />
    )}
    {flag.emblem === 'stripe' && (
      <>
        <rect x="0" y="20" width="160" height="18" fill={flag.accent} />
        <rect x="0" y="66" width="160" height="18" fill={flag.accent} />
      </>
    )}
    {flag.emblem === 'cross' && (
      <>
        <rect x="68" y="0" width="24" height="104" fill={flag.accent} />
        <rect x="0" y="40" width="160" height="24" fill={flag.accent} />
      </>
    )}
    {flag.emblem === 'chevron' && (
      <polygon points="24,80 80,22 136,80 112,80 80,46 48,80" fill={flag.accent} />
    )}
    {flag.emblem === 'circle' && (
      <circle cx="80" cy="52" r="28" fill={flag.accent} />
    )}
  </svg>
);

type SlacklinePreset = 'demo' | 'balladeer';

const SLACKLINE_PRESETS: Record<
  SlacklinePreset,
  { label: string; trials: number; summary: string }
> = {
  demo: {
    label: 'Quick Demo (24 trials)',
    trials: 24,
    summary: '24 flags · 2.0s presentation window · ~48s total',
  },
  balladeer: {
    label: 'Standard Level (60 trials)',
    trials: 60,
    summary: '60 flags · 2.0s presentation window · 2m 00s total (Levels 1/6/11)',
  },
};

function playTone(freq: number, ms: number) {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.07, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + ms / 1000);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + ms / 1000);
  } catch {
    // Ignore audio context block
  }
}

interface TrialSpec {
  index: number;
  level: 1 | 6 | 11;
  flag: FlagDesign;
  isMatch: boolean;
}

const SLACKLINE_LEVELS: Array<1 | 6 | 11> = [1, 6, 11];

function buildTrialSequence(count: number, target: FlagDesign): TrialSpec[] {
  const distractors = FLAG_CATALOG.filter(f => f.id !== target.id);
  const seq: TrialSpec[] = [];
  const perLevel = Math.max(1, Math.ceil(count / SLACKLINE_LEVELS.length));
  for (let i = 0; i < count; i++) {
    const level = SLACKLINE_LEVELS[Math.min(SLACKLINE_LEVELS.length - 1, Math.floor(i / perLevel))];
    const isMatch = Math.random() < 0.4;
    const flag = isMatch
      ? target
      : distractors[Math.floor(Math.random() * distractors.length)];
    seq.push({ index: i, level, flag, isMatch });
  }
  return seq;
}

export const AttentionSlacklineTask: React.FC<AttentionSlacklineTaskProps> = ({
  participantId,
  participantAge,
  currentGaze,
  isSimulated,
  onToggleSimulated,
  onSimulateMouseMove,
  onRecordingStart,
  hardwareStatus,
  onFinishSession,
  onAbort,
  batteryStage,
}) => {
  const [phase, setPhase] = useState<'BRIEFING' | 'RUNNING'>('BRIEFING');
  const [preset, setPreset] = useState<SlacklinePreset>('demo');
  const [targetFlag] = useState<FlagDesign>(FLAG_CATALOG[0]);
  const [trials, setTrials] = useState<TrialSpec[]>(() =>
    buildTrialSequence(SLACKLINE_PRESETS.demo.trials, FLAG_CATALOG[0])
  );
  const [trialIndex, setTrialIndex] = useState<number>(0);
  const [respondedThisTrial, setRespondedThisTrial] = useState<boolean>(false);
  const [lastFeedback, setLastFeedback] = useState<'HIT' | 'COMMISSION' | null>(null);

  // Metrics (high-frequency capture kept in refs, synced to HUD once per second)
  const [sessionTime, setSessionTime] = useState<number>(0);
  const [liveTelemetry, setLiveTelemetry] = useState<{
    validGazeSeconds: number;
    interruptionCount: number;
    longestGap: number;
    focusPct: number;
    sqi: SignalQualityIndex;
  }>(() => ({
    validGazeSeconds: 0,
    interruptionCount: 0,
    longestGap: 0,
    focusPct: 100,
    sqi: calculateSQI(1, 0, 0, []),
  }));

  // Behavioral & high-frequency gaze refs
  const hitsRef = useRef<number>(0);
  const commissionsRef = useRef<number>(0);
  const omissionsRef = useRef<number>(0);
  const rtsRef = useRef<number[]>([]);
  const slacklineEventsRef = useRef<SlacklineEventRecord[]>([]);
  const latestOnTargetRoiRef = useRef<boolean>(false);
  const trialStartMsRef = useRef<number>(Date.now());
  const respondedRef = useRef<boolean>(false);
  const gazeHistoryRef = useRef<GazePoint[]>([]);
  const validGazeSecondsRef = useRef<number>(0);
  const interruptionsRef = useRef<InterruptionEvent[]>([]);
  const longestGapRef = useRef<number>(0);
  const sessionTimeRef = useRef<number>(0);
  const validGazeSampleCountRef = useRef<number>(0);
  const onTargetRoiSampleCountRef = useRef<number>(0);

  const [displayCounts, setDisplayCounts] = useState({ hits: 0, commissions: 0, omissions: 0 });

  // HUD
  const [showCrosshair, setShowCrosshair] = useState<boolean>(true);
  const [showHeatmap, setShowHeatmap] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [showMetricsDrawer, setShowMetricsDrawer] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(Boolean(document.fullscreenElement));
  const [viewportTick, setViewportTick] = useState<number>(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const targetRoiRef = useRef<HTMLDivElement>(null);
  const activeRoiRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lastSampleTimeRef = useRef<number>(Date.now());
  const inGapRef = useRef<boolean>(false);
  const gapStartRef = useRef<number>(0);
  const taskStartMsRef = useRef<number>(Date.now());
  const finishedRef = useRef<boolean>(false);

  const handleSelectPreset = (next: SlacklinePreset) => {
    setPreset(next);
    setTrials(buildTrialSequence(SLACKLINE_PRESETS[next].trials, targetFlag));
  };

  useEffect(() => {
    const onResize = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
      setViewportTick(v => v + 1);
    };
    window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('fullscreenchange', onResize);
    };
  }, []);

  const exitFullscreenSafe = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
    } catch {
      // Ignore
    }
  };

  const toggleNativeFullscreen = async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch {
      // Ignore
    }
  };

  const finalizeSession = useCallback(
    async (completedTrialsCount: number) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      await exitFullscreenSafe();

      const dur = Math.max(1, sessionTimeRef.current);
      const validSec = validGazeSecondsRef.current;
      const maxGap = longestGapRef.current;
      const gaps = [...interruptionsRef.current];
      const history = [...gazeHistoryRef.current];
      const nominalDurationSeconds = trials.length * 2;
      const sqi = calculateSQI(dur, validSec, maxGap, gaps, nominalDurationSeconds);

      const hits = hitsRef.current;
      const commissions = commissionsRef.current;
      const omissions = omissionsRef.current;
      const rts = rtsRef.current;

      // Never fabricate fallback RT or focus values when unmeasured
      const rtMeanMs =
        rts.length > 0 ? rts.reduce((a, b) => a + b, 0) / rts.length : undefined;
      const rtSdMs =
        rts.length > 1 && rtMeanMs !== undefined
          ? Math.sqrt(
              rts.reduce((acc, r) => acc + Math.pow(r - rtMeanMs, 2), 0) / (rts.length - 1)
            )
          : undefined;

      const validCount = validGazeSampleCountRef.current;
      const onFlagCount = onTargetRoiSampleCountRef.current;
      const focusRatio = validCount > 0 ? onFlagCount / validCount : undefined;

      const totalEval = Math.max(1, completedTrialsCount);
      const correctTrials = Math.max(0, totalEval - commissions - omissions);
      const accuracyPct = Number(((correctTrials / totalEval) * 100).toFixed(1));
      const events = [...slacklineEventsRef.current];
      const levelsPresent = Array.from(new Set(events.map(e => e.level))).sort((a, b) => a - b);

      const behavioralMetrics: BehavioralTaskMetrics = {
        taskType: 'attention-slackline',
        hits,
        commissions,
        omissions,
        accuracyPct,
        trialsCompleted: completedTrialsCount,
        totalTrials: trials.length,
        rtMeanMs: rtMeanMs !== undefined ? Math.round(rtMeanMs) : undefined,
        rtSdMs: rtSdMs !== undefined ? Math.round(rtSdMs) : undefined,
        focusRatio: focusRatio !== undefined ? Number(focusRatio.toFixed(3)) : undefined,
        slacklineLevelsPresent: levelsPresent,
        slacklineEvents: events,
        abbreviatedDemo: preset === 'demo',
      };

      onFinishSession({
        gazePoints: history,
        interruptions: gaps,
        durationSeconds: dur,
        validGazeSeconds: validSec,
        sqi,
        behavioralMetrics,
        nominalDurationSeconds,
        abbreviatedDemo: preset === 'demo',
      });
    },
    [trials.length, onFinishSession, preset]
  );

  // Trigger user MATCH response (Spacebar or button click) — also logs canonical duplicated presses
  const handleMatchResponse = useCallback(() => {
    if (phase !== 'RUNNING') return;
    const currentTrial = trials[trialIndex];
    if (!currentTrial) return;

    const now = Date.now();
    const rtMs = Math.max(50, Math.min(2000, now - trialStartMsRef.current));
    const rtSec = Number((rtMs / 1000).toFixed(4));
    const generalTimeSec = Number(((now - taskStartMsRef.current) / 1000).toFixed(4));
    const focusAtPress = latestOnTargetRoiRef.current;

    if (respondedRef.current) {
      // Canonical BALLADEER duplicated press event (beh_sl_*_duplicates)
      slacklineEventsRef.current.push({
        level: currentTrial.level,
        reacted: true,
        correct: currentTrial.isMatch,
        duplicated: true,
        rt: rtSec,
        flags: currentTrial.isMatch ? [1] : [-1],
        focus: focusAtPress,
        time: generalTimeSec,
      });
      return;
    }

    respondedRef.current = true;
    setRespondedThisTrial(true);

    if (currentTrial.isMatch) {
      hitsRef.current += 1;
      rtsRef.current.push(rtMs);
      slacklineEventsRef.current.push({
        level: currentTrial.level,
        reacted: true,
        correct: true,
        duplicated: false,
        rt: rtSec,
        flags: [1],
        focus: focusAtPress,
        time: generalTimeSec,
      });
      setLastFeedback('HIT');
      if (!isMuted) playTone(780, 90);
    } else {
      commissionsRef.current += 1;
      slacklineEventsRef.current.push({
        level: currentTrial.level,
        reacted: true,
        correct: false,
        duplicated: false,
        rt: rtSec,
        flags: [2],
        focus: focusAtPress,
        time: generalTimeSec,
      });
      setLastFeedback('COMMISSION');
      if (!isMuted) playTone(260, 120);
    }
    setDisplayCounts({
      hits: hitsRef.current,
      commissions: commissionsRef.current,
      omissions: omissionsRef.current,
    });
  }, [phase, trials, trialIndex, isMuted]);

  // Keyboard Spacebar binding
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (phase === 'RUNNING' && (e.code === 'Space' || e.key === ' ')) {
        e.preventDefault();
        handleMatchResponse();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, handleMatchResponse]);

  const finalizeSessionRef = useRef(finalizeSession);
  useEffect(() => {
    finalizeSessionRef.current = finalizeSession;
  }, [finalizeSession]);

  // Exact 2.0-second trial pacing across BALLADEER Levels 1, 6, 11
  useEffect(() => {
    if (phase !== 'RUNNING') return;
    trialStartMsRef.current = Date.now();
    respondedRef.current = false;
    setRespondedThisTrial(false);
    setLastFeedback(null);

    const currentTrial = trials[trialIndex];
    const totalTrials = trials.length;

    const timer = setTimeout(() => {
      if (currentTrial && currentTrial.isMatch && !respondedRef.current) {
        omissionsRef.current += 1;
        slacklineEventsRef.current.push({
          level: currentTrial.level,
          reacted: false,
          correct: false,
          duplicated: false,
          rt: null,
          flags: [1],
          focus: latestOnTargetRoiRef.current,
          time: Number(((Date.now() - taskStartMsRef.current) / 1000).toFixed(4)),
        });
        setDisplayCounts({
          hits: hitsRef.current,
          commissions: commissionsRef.current,
          omissions: omissionsRef.current,
        });
      }

      if (trialIndex + 1 >= totalTrials) {
        finalizeSessionRef.current(totalTrials);
      } else {
        setTrialIndex(i => i + 1);
      }
    }, 2000);

    return () => clearTimeout(timer);
  }, [phase, trialIndex, trials]);

  // 1-second session elapsed clock + HUD telemetry sync
  useEffect(() => {
    if (phase !== 'RUNNING') return;
    const interval = setInterval(() => {
      sessionTimeRef.current += 1;
      const nextSessionTime = sessionTimeRef.current;
      setSessionTime(nextSessionTime);

      const validCount = validGazeSampleCountRef.current;
      const focusPct =
        validCount > 0 ? Math.round((onTargetRoiSampleCountRef.current / validCount) * 100) : 100;
      const sqi = calculateSQI(
        Math.max(1, nextSessionTime),
        validGazeSecondsRef.current,
        longestGapRef.current,
        interruptionsRef.current
      );

      setLiveTelemetry({
        validGazeSeconds: validGazeSecondsRef.current,
        interruptionCount: interruptionsRef.current.length,
        longestGap: longestGapRef.current,
        focusPct,
        sqi,
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [phase]);

  // Real-time gaze capture + binary ROI check (ref-only, zero per-frame setState)
  useEffect(() => {
    if (phase !== 'RUNNING' || !currentGaze) return;

    const now = Date.now();
    const dt = (now - lastSampleTimeRef.current) / 1000;
    lastSampleTimeRef.current = now;

    if (currentGaze.valid) {
      validGazeSecondsRef.current += Math.min(Math.max(0, dt), 0.1);
      if (inGapRef.current) {
        const gapDur = (now - gapStartRef.current) / 1000;
        if (gapDur >= 0.1) {
          const elapsed = (now - taskStartMsRef.current) / 1000;
          interruptionsRef.current.push({
            start: Number(Math.max(0, elapsed - gapDur).toFixed(2)),
            end: Number(elapsed.toFixed(2)),
            duration: Number(gapDur.toFixed(2)),
            reason: isSimulated ? 'Simulated gaze gap' : 'Ocular tracking loss / blink',
          });
          if (gapDur > longestGapRef.current) {
            longestGapRef.current = gapDur;
          }
        }
        inGapRef.current = false;
      }
    } else if (!inGapRef.current) {
      inGapRef.current = true;
      gapStartRef.current = now;
    }

    // Check coarse Region of Interest overlap (with generous webcam ROI margin per Dr. Abi)
    let onTargetRoi = false;
    if (containerRef.current) {
      const cRect = containerRef.current.getBoundingClientRect();
      const px = currentGaze.x * cRect.width;
      const py = currentGaze.y * cRect.height;
      const pad = 48; // webcam ROI tolerance margin

      const checkBox = (el: HTMLDivElement | null) => {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return (
          px >= r.left - pad &&
          px <= r.right + pad &&
          py >= r.top - pad &&
          py <= r.bottom + pad
        );
      };

      onTargetRoi = checkBox(targetRoiRef.current) || checkBox(activeRoiRef.current);
    }

    if (currentGaze.valid) {
      latestOnTargetRoiRef.current = onTargetRoi;
      validGazeSampleCountRef.current += 1;
      if (onTargetRoi) {
        onTargetRoiSampleCountRef.current += 1;
      }
    }

    const pt: GazePoint = {
      ...currentGaze,
      t: now - taskStartMsRef.current,
      videoTime: (now - taskStartMsRef.current) / 1000,
      onTargetRoi,
    };

    const history = gazeHistoryRef.current;
    history.push(pt);
    if (history.length > 25000) {
      history.shift();
    }
  }, [currentGaze, phase, isSimulated]);

  // Render full-screen gaze overlay canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !containerRef.current) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = containerRef.current.clientWidth;
    const height = containerRef.current.clientHeight;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.clearRect(0, 0, width, height);

    if (showHeatmap) {
      const validPts = gazeHistoryRef.current.filter(p => p.valid).slice(-240);
      validPts.forEach((p, idx) => {
        if (idx % 3 !== 0) return;
        const hx = p.x * width;
        const hy = p.y * height;
        const grad = ctx.createRadialGradient(hx, hy, 0, hx, hy, 48);
        grad.addColorStop(0, 'rgba(6, 182, 212, 0.25)');
        grad.addColorStop(0.5, 'rgba(245, 158, 11, 0.12)');
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(hx, hy, 48, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    if (showCrosshair && currentGaze && phase === 'RUNNING') {
      const gx = currentGaze.x * width;
      const gy = currentGaze.y * height;
      ctx.strokeStyle = currentGaze.valid ? 'rgba(6, 182, 212, 0.9)' : 'rgba(244, 63, 94, 0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(gx, gy, 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = currentGaze.valid ? '#22D3EE' : '#F43F5E';
      ctx.beginPath();
      ctx.arc(gx, gy, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [currentGaze, showCrosshair, showHeatmap, phase, viewportTick]);

  const handleStart = () => {
    taskStartMsRef.current = Date.now();
    lastSampleTimeRef.current = Date.now();
    finishedRef.current = false;
    hitsRef.current = 0;
    commissionsRef.current = 0;
    omissionsRef.current = 0;
    rtsRef.current = [];
    slacklineEventsRef.current = [];
    latestOnTargetRoiRef.current = false;
    gazeHistoryRef.current = [];
    validGazeSecondsRef.current = 0;
    interruptionsRef.current = [];
    longestGapRef.current = 0;
    sessionTimeRef.current = 0;
    validGazeSampleCountRef.current = 0;
    onTargetRoiSampleCountRef.current = 0;
    inGapRef.current = false;
    setSessionTime(0);
    setDisplayCounts({ hits: 0, commissions: 0, omissions: 0 });
    setLiveTelemetry({
      validGazeSeconds: 0,
      interruptionCount: 0,
      longestGap: 0,
      focusPct: 100,
      sqi: calculateSQI(1, 0, 0, []),
    });
    setTrialIndex(0);
    setPhase('RUNNING');
    onRecordingStart?.();
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    onSimulateMouseMove?.(
      (e.clientX - rect.left) / rect.width,
      (e.clientY - rect.top) / rect.height
    );
  };

  const liveSqi = liveTelemetry.sqi;
  const liveFocusPct = liveTelemetry.focusPct;
  const activeTrial = trials[trialIndex];

  return (
    <div
      ref={containerRef}
      data-re-aoi-name="Attention-Slackline-Arena"
      onMouseMove={handleMouseMove}
      className="fixed inset-0 z-50 w-screen h-screen bg-slate-950 text-slate-100 flex flex-col overflow-hidden select-none"
    >
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none z-20" />

      {/* Top Precision Telemetry Ribbon */}
      <header className="relative z-30 h-14 px-4 bg-slate-900/95 border-b border-slate-800 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 text-xs font-mono min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              currentGaze?.valid ? 'bg-emerald-400' : 'bg-rose-500'
            }`}
          />
          <span className="font-sans font-semibold text-white whitespace-nowrap">
            {batteryStage
              ? `Stage ${batteryStage.current}/${batteryStage.total} · Attention Slackline`
              : 'Attention Slackline'}
          </span>
          {phase === 'RUNNING' && hardwareStatus && <span className="text-emerald-300 hidden lg:inline text-[10px] whitespace-nowrap">{hardwareStatus}</span>}
          <span className="text-slate-600 hidden sm:inline">/</span>
          <span className="text-slate-400 hidden sm:inline tabular-nums">{participantId}</span>
          <span className="text-slate-600">|</span>
          <span className="flex items-center gap-1 text-cyan-300 tabular-nums">
            <Activity className="w-3.5 h-3.5" />
            L{activeTrial?.level ?? 1} · Trial {Math.min(trialIndex + 1, trials.length)}/{trials.length}
          </span>
          <span className="text-slate-600 hidden md:inline">|</span>
          <span className="text-emerald-300 hidden md:inline tabular-nums">
            Flag ROI Focus {liveFocusPct}%
          </span>
          <span className="text-slate-600 hidden lg:inline">|</span>
          <span className="text-slate-300 hidden lg:inline tabular-nums">SQI {liveSqi.score}</span>
        </div>

        <div className="flex items-center gap-1.5 text-xs shrink-0">
          <button
            type="button"
            onClick={() => setIsMuted(m => !m)}
            className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300"
            title={isMuted ? 'Unmute tones' : 'Mute tones'}
          >
            {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => setShowCrosshair(v => !v)}
            className={`px-2 py-1 rounded-lg border whitespace-nowrap ${
              showCrosshair
                ? 'bg-cyan-950 border-cyan-600 text-cyan-200'
                : 'bg-slate-900 border-slate-800 text-slate-400'
            }`}
          >
            <Eye className="w-3.5 h-3.5 inline mr-1" />
            Gaze
          </button>
          <button
            type="button"
            onClick={() => setShowHeatmap(v => !v)}
            className={`px-2 py-1 rounded-lg border whitespace-nowrap hidden sm:inline-flex items-center gap-1 ${
              showHeatmap
                ? 'bg-amber-950 border-amber-600 text-amber-200'
                : 'bg-slate-900 border-slate-800 text-slate-400'
            }`}
          >
            <Flame className="w-3.5 h-3.5" />
            ROI Heat
          </button>
          <button
            type="button"
            onClick={() => setShowMetricsDrawer(v => !v)}
            className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 whitespace-nowrap"
          >
            <BarChart3 className="w-3.5 h-3.5 inline mr-1" />
            SQI
          </button>
          <button
            type="button"
            onClick={toggleNativeFullscreen}
            className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>

          {phase === 'RUNNING' && (
            <button
              type="button"
              onClick={() => finalizeSession(trialIndex + 1)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-semibold whitespace-nowrap"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{batteryStage?.finishLabel ?? 'Complete & Evaluate ML'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={async () => {
              await exitFullscreenSafe();
              onAbort();
            }}
            className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 hover:text-rose-300"
            title="Abort session"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {phase === 'BRIEFING' ? (
        <div className="flex-1 flex items-center justify-center p-6 overflow-y-auto">
          <div className="w-full max-w-xl bg-slate-900 border border-slate-800 rounded-2xl p-8 space-y-6">
            <div>
              <div className="text-xs font-mono text-cyan-400">
                BALLADEER Task 2 · Go/No-Go Continuous Performance Test
              </div>
              <h2 className="text-2xl font-bold text-white mt-1">
                Attention Slackline Protocol
              </h2>
              <p className="text-sm text-slate-400 mt-2 leading-relaxed">
                A <strong className="text-white">Target Flag</strong> stays pinned at the top-left. Each mountain flag appears in the center for <strong className="text-white">2.0 seconds</strong>. Press <strong className="text-cyan-300">Spacebar</strong> (or click Match) as quickly as possible ONLY when the center flag matches the Target Flag.
              </p>
            </div>

            <div className="flex items-center gap-5 p-4 rounded-xl bg-slate-950 border border-slate-800">
              <FlagGraphic flag={targetFlag} width={112} height={72} />
              <div className="space-y-1">
                <div className="text-xs font-mono text-cyan-400">Target Flag for This Session</div>
                <div className="text-sm font-semibold text-white">{targetFlag.label}</div>
                <div className="text-xs text-slate-400">
                  Do not press anything for non-matching flags.
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(['demo', 'balladeer'] as SlacklinePreset[]).map(key => (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleSelectPreset(key)}
                  className={`p-3.5 rounded-xl border text-left transition-colors ${
                    preset === key
                      ? 'bg-slate-800 border-cyan-500 text-white'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                  }`}
                >
                  <div className="text-xs font-semibold">{SLACKLINE_PRESETS[key].label}</div>
                  <div className="text-[11px] text-slate-400 mt-1">{SLACKLINE_PRESETS[key].summary}</div>
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-800">
              <div className="text-xs text-slate-400 font-mono">
                Outputs: et_sl_l11_focus_ratio · beh_sl_rt_sd · commissions
              </div>
              <button
                type="button"
                onClick={handleStart}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <Play className="w-4 h-4" />
                <span>Start Slackline CPT</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Active Slackline Arena */
        <div className="flex-1 relative flex flex-col items-center justify-center p-6 z-10">
          {/* Top-Left Pinned Target Flag ROI */}
          <div
            ref={targetRoiRef}
            data-re-aoi-name="Slackline-Target-Flag-ROI"
            className="absolute top-6 left-6 p-4 rounded-2xl bg-slate-900/90 border border-slate-700 space-y-2"
          >
            <div className="text-xs font-mono text-cyan-400">Target Flag (ROI 1)</div>
            <FlagGraphic flag={targetFlag} width={140} height={90} />
            <div className="text-xs text-slate-300 font-medium">{targetFlag.label}</div>
          </div>

          {/* Top-Right Compact Score Counter */}
          <div className="absolute top-6 right-6 p-4 rounded-2xl bg-slate-900/80 border border-slate-800 text-xs font-mono space-y-1 text-right">
            <div className="text-emerald-400 tabular-nums">Hits: {displayCounts.hits}</div>
            <div className="text-amber-400 tabular-nums">False Alarms: {displayCounts.commissions}</div>
            <div className="text-slate-400 tabular-nums">Missed: {displayCounts.omissions}</div>
          </div>

          {/* Center Mountain Flag ROI */}
          <div
            ref={activeRoiRef}
            data-re-aoi-name="Slackline-Active-Flag-ROI"
            className="flex flex-col items-center gap-6 p-10 rounded-3xl bg-slate-900/80 border border-slate-800 min-w-[340px]"
          >
            <div className="w-full space-y-2 text-center">
              <div className="text-xs font-mono text-cyan-300 tabular-nums">
                Flag #{trialIndex + 1} of {trials.length} · Auto-advances every 2.0s
              </div>
              <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-cyan-500 transition-all duration-300"
                  style={{ width: `${Math.round(((trialIndex + 1) / trials.length) * 100)}%` }}
                />
              </div>
            </div>

            {activeTrial && (
              <div
                key={activeTrial.index}
                className="transition-transform duration-150"
              >
                <FlagGraphic flag={activeTrial.flag} width={260} height={168} />
              </div>
            )}

            <div className="h-5 text-xs font-mono">
              {lastFeedback === 'HIT' && (
                <span className="text-emerald-400 font-semibold">Correct Match Recorded</span>
              )}
              {lastFeedback === 'COMMISSION' && (
                <span className="text-amber-400 font-semibold">Commission Error (Non-Matching Flag)</span>
              )}
              {!lastFeedback && (
                <span className="text-slate-500">Press Spacebar or click below only on match</span>
              )}
            </div>

            <button
              type="button"
              onClick={handleMatchResponse}
              disabled={respondedThisTrial}
              className={`w-full py-3.5 px-8 rounded-xl text-sm font-bold transition-colors ${
                respondedThisTrial
                  ? 'bg-slate-800 text-slate-500 cursor-default'
                  : 'bg-cyan-600 hover:bg-cyan-500 text-white shadow-lg'
              }`}
            >
              {respondedThisTrial ? 'Response Logged' : 'MATCH TARGET FLAG (Spacebar)'}
            </button>
          </div>
        </div>
      )}

      {/* Collapsible SQI & RQ2 Fragmentation Drawer */}
      {showMetricsDrawer && (
        <div className="absolute top-16 right-4 z-40 w-80 bg-slate-900/95 backdrop-blur-md text-white p-5 rounded-2xl border border-slate-700 shadow-2xl space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
            <div>
              <div className="text-xs font-mono text-slate-400">Signal Quality & Fragmentation</div>
              <div className="text-[11px] text-slate-500">Age {participantAge} · Coarse Flag ROI</div>
            </div>
            <span className="text-xs font-mono font-semibold text-cyan-300">{liveSqi.rating}</span>
          </div>
          <div className="grid grid-cols-2 gap-3 font-mono">
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
              <div className="text-[11px] text-slate-400">SQI Score</div>
              <div className="text-2xl font-bold tabular-nums mt-0.5">{liveSqi.score}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
              <div className="text-[11px] text-slate-400">Fragmentation</div>
              <div className="text-2xl font-bold tabular-nums mt-0.5">
                {liveSqi.fragmentationRatePerMin ?? 0}
                <span className="text-[10px] text-slate-400 ml-1">/min</span>
              </div>
              <div className="text-[10px] text-amber-300 mt-0.5">
                Risk: {liveSqi.fragmentationRisk ?? 'LOW'}
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between pt-2 border-t border-slate-800 text-xs">
            <span className="text-slate-400">
              {isSimulated ? 'Cursor Emulation' : 'MediaPipe 3D Iris'}
            </span>
            <button
              type="button"
              onClick={() => onToggleSimulated(!isSimulated)}
              className="text-cyan-400 hover:underline font-medium"
            >
              {isSimulated ? 'Switch to Webcam' : 'Switch to Cursor'}
            </button>
          </div>
        </div>
      )}

      {isSimulated && phase === 'RUNNING' && (
        <div className="absolute bottom-3 left-4 z-30 flex items-center gap-2 bg-slate-900/90 px-3 py-1.5 rounded-lg border border-amber-600/50 text-xs text-amber-200">
          <MousePointer className="w-3.5 h-3.5" />
          <span>Cursor Mode: Aim cursor over the Target or Active Flag to record ROI focus</span>
        </div>
      )}
    </div>
  );
};
