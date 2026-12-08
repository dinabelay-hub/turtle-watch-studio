import React, { useState, useEffect, useRef } from 'react';
import { GazePoint, InterruptionEvent, SignalQualityIndex } from '../types';
import { calculateSQI } from '../services/featureExtractor';
import {
  Play,
  Pause,
  RotateCcw,
  Eye,
  CheckCircle2,
  Flame,
  Activity,
  Layers,
  MousePointer,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  BarChart3,
  X,
} from 'lucide-react';

interface StimulusPlayerProps {
  videoId: string;
  participantId: string;
  participantAge: number;
  onRecordingStart?: () => void;
  hardwareStatus?: string;
  onFinishSession: (data: {
    gazePoints: GazePoint[];
    interruptions: InterruptionEvent[];
    durationSeconds: number;
    validGazeSeconds: number;
    sqi: SignalQualityIndex;
  }) => void;
  onAbort: () => void;
  currentGaze: GazePoint | null;
  onSimulateMouseMove?: (x: number, y: number) => void;
  isSimulated: boolean;
  onToggleSimulated: (sim: boolean) => void;
  onOpenRealEye?: () => void;
}

export const StimulusPlayer: React.FC<StimulusPlayerProps> = ({
  videoId = 'HNXxJIhVALI',
  participantId,
  participantAge,
  onRecordingStart,
  hardwareStatus,
  onFinishSession,
  onAbort,
  currentGaze,
  onSimulateMouseMove,
  isSimulated,
  onToggleSimulated,
}) => {
  const wearableStarted = useRef(false);
  useEffect(() => {
    if (!wearableStarted.current) {
      wearableStarted.current = true;
      onRecordingStart?.();
    }
  }, [onRecordingStart]);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [sessionTime, setSessionTime] = useState<number>(0);
  const [liveTelemetry, setLiveTelemetry] = useState<{
    validGazeSeconds: number;
    interruptionCount: number;
    longestGap: number;
    sqi: SignalQualityIndex;
  }>(() => ({
    validGazeSeconds: 0,
    interruptionCount: 0,
    longestGap: 0,
    sqi: calculateSQI(1, 0, 0, []),
  }));

  // Visualization options (Scanpath and Heatmap defaulted to OFF for natural viewing)
  const [showScanpath, setShowScanpath] = useState<boolean>(false);
  const [showHeatmap, setShowHeatmap] = useState<boolean>(false);
  const [showCrosshair, setShowCrosshair] = useState<boolean>(true);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [showMetricsDrawer, setShowMetricsDrawer] = useState<boolean>(false);
  const [showGuidanceToast, setShowGuidanceToast] = useState<boolean>(true);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(Boolean(document.fullscreenElement));
  const [viewportTick, setViewportTick] = useState<number>(0);

  // References (high-frequency gaze capture stored in refs to avoid per-frame React state cascades)
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lastSampleTimeRef = useRef<number>(Date.now());
  const inGapRef = useRef<boolean>(false);
  const gapStartRef = useRef<number>(0);
  const sessionTimeRef = useRef<number>(0);
  const validGazeSecondsRef = useRef<number>(0);
  const gazeHistoryRef = useRef<GazePoint[]>([]);
  const interruptionsRef = useRef<InterruptionEvent[]>([]);
  const longestGapRef = useRef<number>(0);

  // Auto-hide the participant guidance toast after 6 seconds for unobstructed full-screen viewing
  useEffect(() => {
    const timer = setTimeout(() => setShowGuidanceToast(false), 6000);
    return () => clearTimeout(timer);
  }, []);

  // Track native fullscreen & viewport resizes so overlay canvas always matches 100% of screen
  useEffect(() => {
    const handleResizeOrFs = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
      setViewportTick(t => t + 1);
    };
    window.addEventListener('resize', handleResizeOrFs);
    document.addEventListener('fullscreenchange', handleResizeOrFs);
    return () => {
      window.removeEventListener('resize', handleResizeOrFs);
      document.removeEventListener('fullscreenchange', handleResizeOrFs);
    };
  }, []);

  const toggleNativeFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Remain in full-viewport fixed mode if iframe blocks native Fullscreen API
    }
  };

  // Session duration timer + 1 Hz HUD telemetry sync
  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;
    if (isPlaying) {
      interval = setInterval(() => {
        sessionTimeRef.current += 1;
        const nextSec = sessionTimeRef.current;
        setSessionTime(nextSec);

        const nextSqi = calculateSQI(
          Math.max(1, nextSec),
          validGazeSecondsRef.current,
          longestGapRef.current,
          interruptionsRef.current
        );
        setLiveTelemetry({
          validGazeSeconds: validGazeSecondsRef.current,
          interruptionCount: interruptionsRef.current.length,
          longestGap: longestGapRef.current,
          sqi: nextSqi,
        });
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [isPlaying]);

  // Real-time gaze points collection (ref-only, zero per-frame setState)
  useEffect(() => {
    if (!isPlaying || !currentGaze) return;

    const now = Date.now();
    const dt = (now - lastSampleTimeRef.current) / 1000;
    lastSampleTimeRef.current = now;
    const elapsedSec = sessionTimeRef.current;

    if (currentGaze.valid) {
      validGazeSecondsRef.current += Math.min(Math.max(0, dt), 0.1);

      if (inGapRef.current) {
        const gapDuration = (now - gapStartRef.current) / 1000;
        if (gapDuration >= 0.1) {
          const newInterruption: InterruptionEvent = {
            start: Number(Math.max(0, elapsedSec - gapDuration).toFixed(2)),
            end: Number(elapsedSec.toFixed(2)),
            duration: Number(gapDuration.toFixed(2)),
            reason: isSimulated ? 'Simulated saccade jump / blink' : 'Ocular tracking loss',
          };
          interruptionsRef.current.push(newInterruption);
          if (gapDuration > longestGapRef.current) {
            longestGapRef.current = gapDuration;
          }
        }
        inGapRef.current = false;
      }
    } else {
      if (!inGapRef.current) {
        inGapRef.current = true;
        gapStartRef.current = now;
      }
    }

    const ptWithVideoTime: GazePoint = {
      ...currentGaze,
      videoTime: elapsedSec,
      t: elapsedSec * 1000,
    };

    const history = gazeHistoryRef.current;
    history.push(ptWithVideoTime);
    if (history.length > 6000) {
      history.shift();
    }
  }, [currentGaze, isPlaying, isSimulated]);

  // Render Full-Screen Canvas Scanpath, Fixation-Clustered Heatmap & Gaze Crosshair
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

    const validPoints =
      showHeatmap || showScanpath ? gazeHistoryRef.current.filter(p => p.valid) : [];
    const fixations: Array<{ x: number; y: number; dwellMs: number; count: number }> = [];
    let curFix: { xSum: number; ySum: number; count: number } | null = null;
    const CLUSTER_RADIUS = 0.045;

    for (const p of validPoints) {
      if (!curFix) {
        curFix = { xSum: p.x, ySum: p.y, count: 1 };
      } else {
        const avgX = curFix.xSum / curFix.count;
        const avgY = curFix.ySum / curFix.count;
        const dist = Math.hypot(p.x - avgX, p.y - avgY);
        if (dist < CLUSTER_RADIUS) {
          curFix.xSum += p.x;
          curFix.ySum += p.y;
          curFix.count++;
        } else {
          if (curFix.count >= 4) {
            fixations.push({
              x: curFix.xSum / curFix.count,
              y: curFix.ySum / curFix.count,
              dwellMs: curFix.count * 33,
              count: curFix.count,
            });
          }
          curFix = { xSum: p.x, ySum: p.y, count: 1 };
        }
      }
    }
    if (curFix && curFix.count >= 4) {
      fixations.push({
        x: curFix.xSum / curFix.count,
        y: curFix.ySum / curFix.count,
        dwellMs: curFix.count * 33,
        count: curFix.count,
      });
    }

    const mergedHeatZones: Array<{ x: number; y: number; dwellMs: number }> = [];
    for (const f of fixations) {
      const existing = mergedHeatZones.find(m => Math.hypot(m.x - f.x, m.y - f.y) < 0.055);
      if (existing) {
        existing.x = (existing.x * existing.dwellMs + f.x * f.dwellMs) / (existing.dwellMs + f.dwellMs);
        existing.y = (existing.y * existing.dwellMs + f.y * f.dwellMs) / (existing.dwellMs + f.dwellMs);
        existing.dwellMs += f.dwellMs;
      } else {
        mergedHeatZones.push({ ...f });
      }
    }

    // 1. Fixation-Clustered Thermal Heatmap
    if (showHeatmap && mergedHeatZones.length > 0) {
      const topHeatZones = mergedHeatZones.slice(-16);
      topHeatZones.forEach(zone => {
        const hx = zone.x * width;
        const hy = zone.y * height;
        const rad = Math.min(80, Math.max(36, Math.sqrt(zone.dwellMs) * 1.6));
        const intensity = Math.min(1.0, zone.dwellMs / 1400);

        const grad = ctx.createRadialGradient(hx, hy, 0, hx, hy, rad);
        if (intensity > 0.6) {
          grad.addColorStop(0, 'rgba(239, 68, 68, 0.55)');
          grad.addColorStop(0.35, 'rgba(245, 158, 11, 0.35)');
          grad.addColorStop(0.7, 'rgba(16, 185, 129, 0.18)');
          grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        } else if (intensity > 0.3) {
          grad.addColorStop(0, 'rgba(245, 158, 11, 0.45)');
          grad.addColorStop(0.5, 'rgba(16, 185, 129, 0.22)');
          grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        } else {
          grad.addColorStop(0, 'rgba(16, 185, 129, 0.35)');
          grad.addColorStop(0.6, 'rgba(6, 182, 212, 0.15)');
          grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        }

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(hx, hy, rad, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // 2. Scanpath Trajectory
    if (showScanpath && fixations.length > 1) {
      const recentFixations = fixations.slice(-8);

      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(6, 182, 212, 0.75)';
      ctx.beginPath();
      recentFixations.forEach((f, idx) => {
        const fx = f.x * width;
        const fy = f.y * height;
        if (idx === 0) ctx.moveTo(fx, fy);
        else ctx.lineTo(fx, fy);
      });
      ctx.stroke();

      recentFixations.forEach((f, idx) => {
        const fx = f.x * width;
        const fy = f.y * height;

        ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
        ctx.strokeStyle = '#06B6D4';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(fx, fy, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 10px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(idx + 1), fx, fy);
      });
    }

    // 3. Current Live Gaze Crosshair (1:1 Full-Screen Mapped)
    if (showCrosshair && currentGaze) {
      const gx = currentGaze.x * width;
      const gy = currentGaze.y * height;

      if (currentGaze.valid) {
        ctx.strokeStyle = 'rgba(6, 182, 212, 0.9)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(gx, gy, 16, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = '#06B6D4';
        ctx.beginPath();
        ctx.arc(gx, gy, 4.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(gx - 22, gy);
        ctx.lineTo(gx - 6, gy);
        ctx.moveTo(gx + 6, gy);
        ctx.lineTo(gx + 22, gy);
        ctx.moveTo(gx, gy - 22);
        ctx.lineTo(gx, gy - 6);
        ctx.moveTo(gx, gy + 6);
        ctx.lineTo(gx, gy + 22);
        ctx.stroke();
      } else {
        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(gx, gy, 18, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(gx - 9, gy - 9);
        ctx.lineTo(gx + 9, gy + 9);
        ctx.moveTo(gx + 9, gy - 9);
        ctx.lineTo(gx - 9, gy + 9);
        ctx.stroke();
      }
    }
  }, [currentGaze, showScanpath, showHeatmap, showCrosshair, viewportTick]);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    onSimulateMouseMove?.(nx, ny);
  };

  const exitFullscreenSafe = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore
    }
  };

  const handleFinish = async () => {
    setIsPlaying(false);
    await exitFullscreenSafe();
    const dur = Math.max(1, sessionTimeRef.current);
    const validSec = validGazeSecondsRef.current;
    const maxGap = longestGapRef.current;
    const gaps = [...interruptionsRef.current];
    const sqi = calculateSQI(dur, validSec, maxGap, gaps);
    onFinishSession({
      gazePoints: [...gazeHistoryRef.current],
      interruptions: gaps,
      durationSeconds: dur,
      validGazeSeconds: validSec,
      sqi,
    });
  };

  const handleAbort = async () => {
    setIsPlaying(false);
    await exitFullscreenSafe();
    onAbort();
  };

  const liveSqi = liveTelemetry.sqi;
  const validPercent =
    sessionTime > 0 ? Math.min(100, Math.round((liveTelemetry.validGazeSeconds / sessionTime) * 100)) : 100;

  return (
    <div
      ref={containerRef}
      data-re-aoi-name="Stimulus-Video-Player"
      onMouseMove={handleMouseMove}
      className="fixed inset-0 z-50 w-screen h-screen bg-black overflow-hidden select-none"
    >
      {/* Full-Screen YouTube Stimulus Video */}
      <iframe
        key={`yt-${videoId}-${isMuted ? 'muted' : 'sound'}`}
        title="Graduation Project Attention Stimulus Video"
        className="absolute inset-0 w-full h-full pointer-events-none"
        src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&mute=${isMuted ? 1 : 0}&controls=0&loop=1&playlist=${videoId}&enablejsapi=1&origin=${window.location.origin}`}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
        allowFullScreen
      />

      {/* Full-Screen 1:1 Gaze Overlay Canvas */}
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full pointer-events-none z-10"
      />

      {/* Top-Left Compact Live Telemetry Bar */}
      <div
        data-re-aoi-name="Telemetry-HUD"
        className="absolute top-3 left-3 z-30 flex flex-wrap items-center gap-2 bg-slate-950/80 hover:bg-slate-950/95 backdrop-blur-md px-3 py-1.5 rounded-xl border border-slate-700/70 text-xs text-white font-mono shadow-lg transition-colors"
      >
        <span className={`w-2 h-2 rounded-full ${currentGaze?.valid ? 'bg-emerald-400' : 'bg-rose-500 animate-ping'}`} />
        <span className="font-semibold text-slate-200">{participantId}</span>
        {hardwareStatus && <span className="text-emerald-300 hidden lg:inline text-[10px]">{hardwareStatus}</span>}
        <span className="text-slate-600">|</span>
        <Activity className="w-3.5 h-3.5 text-cyan-400" />
        <span>T+{Math.floor(sessionTime / 60)}:{String(sessionTime % 60).padStart(2, '0')}</span>
        <span className="text-slate-600">|</span>
        <span className="text-cyan-300">SQI: {liveSqi.score}</span>
        <span className="text-slate-600">|</span>
        <span className="text-emerald-400">{validPercent}% Valid</span>
        <span className="hidden md:inline text-slate-600">|</span>
        <span className="hidden md:inline text-cyan-200 text-[11px]">{currentGaze?.trackingEngine || 'MediaPipe3D'}</span>
      </div>

      {/* Top-Right Compact Controls Toolbar */}
      <div className="absolute top-3 right-3 z-30 flex flex-wrap items-center gap-1.5 bg-slate-950/80 hover:bg-slate-950/95 backdrop-blur-md p-1.5 rounded-xl border border-slate-700/70 text-xs shadow-lg transition-colors">
        <button
          type="button"
          onClick={() => setIsMuted(!isMuted)}
          className={`flex items-center gap-1 px-2 py-1 rounded-lg transition-colors font-mono font-semibold ${
            !isMuted
              ? 'bg-indigo-600 text-white'
              : 'bg-slate-800 text-slate-400 hover:text-white'
          }`}
          title={!isMuted ? 'Sound ON' : 'Sound MUTED'}
        >
          {!isMuted ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
          <span className="hidden sm:inline">{!isMuted ? 'Sound' : 'Muted'}</span>
        </button>

        <button
          type="button"
          onClick={() => setShowCrosshair(!showCrosshair)}
          className={`flex items-center gap-1 px-2 py-1 rounded-lg transition-colors ${
            showCrosshair
              ? 'bg-emerald-600 text-white font-semibold'
              : 'text-slate-400 hover:text-white bg-slate-800/80'
          }`}
          title="Toggle live gaze crosshair"
        >
          <Eye className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">Gaze</span>
        </button>

        <button
          type="button"
          onClick={() => setShowHeatmap(!showHeatmap)}
          className={`flex items-center gap-1 px-2 py-1 rounded-lg transition-colors ${
            showHeatmap
              ? 'bg-amber-600 text-white font-semibold'
              : 'text-slate-400 hover:text-white bg-slate-800/80'
          }`}
          title="Toggle fixation heatmap"
        >
          <Flame className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">Heatmap</span>
        </button>

        <button
          type="button"
          onClick={() => setShowScanpath(!showScanpath)}
          className={`flex items-center gap-1 px-2 py-1 rounded-lg transition-colors ${
            showScanpath
              ? 'bg-cyan-600 text-white font-semibold'
              : 'text-slate-400 hover:text-white bg-slate-800/80'
          }`}
          title="Toggle scanpath drawing"
        >
          <Layers className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">Scanpath</span>
        </button>

        <button
          type="button"
          onClick={() => setShowMetricsDrawer(v => !v)}
          className={`flex items-center gap-1 px-2 py-1 rounded-lg transition-colors ${
            showMetricsDrawer
              ? 'bg-slate-700 text-white font-semibold'
              : 'text-slate-300 hover:text-white bg-slate-800/80'
          }`}
          title="Toggle live SQI & Interruption metrics panel"
        >
          <BarChart3 className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">SQI</span>
        </button>

        <button
          type="button"
          onClick={toggleNativeFullscreen}
          className="p-1.5 rounded-lg text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-700 transition-colors"
          title={isFullscreen ? 'Exit native fullscreen' : 'Enter native fullscreen'}
        >
          {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
        </button>

        <button
          type="button"
          onClick={() => setIsPlaying(!isPlaying)}
          className="p-1.5 rounded-lg text-slate-200 hover:text-white bg-slate-800/80 hover:bg-slate-700 transition-colors"
          title={isPlaying ? 'Pause recording' : 'Resume recording'}
        >
          {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        </button>

        <button
          type="button"
          onClick={() => {
            sessionTimeRef.current = 0;
            validGazeSecondsRef.current = 0;
            gazeHistoryRef.current = [];
            interruptionsRef.current = [];
            longestGapRef.current = 0;
            inGapRef.current = false;
            setSessionTime(0);
            setLiveTelemetry({
              validGazeSeconds: 0,
              interruptionCount: 0,
              longestGap: 0,
              sqi: calculateSQI(1, 0, 0, []),
            });
          }}
          className="p-1.5 rounded-lg text-slate-400 hover:text-white bg-slate-800/80 hover:bg-slate-700 transition-colors"
          title="Reset session data"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={handleFinish}
          className="flex items-center gap-1.5 px-3 py-1 text-xs font-bold text-white bg-cyan-600 hover:bg-cyan-500 rounded-lg transition-colors shadow-sm"
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Complete & Evaluate ML</span>
        </button>

        <button
          type="button"
          onClick={handleAbort}
          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 bg-slate-800/80 hover:bg-slate-700 transition-colors"
          title="Abort session"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Collapsible Floating SQI & Interruptions Overlay Drawer (keeps video 100% full screen!) */}
      {showMetricsDrawer && (
        <div className="absolute top-16 right-3 z-30 w-80 bg-slate-950/92 backdrop-blur-lg text-white p-5 rounded-2xl border border-slate-800 shadow-2xl space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
            <div>
              <h3 className="text-xs uppercase font-mono tracking-wider text-slate-400">
                Signal Quality Index (SQI)
              </h3>
              <p className="text-[11px] text-slate-500">Age {participantAge} y/o · Full-Screen 30 Hz</p>
            </div>
            <span className={`text-[10px] font-mono px-2 py-0.5 rounded font-bold ${
              liveSqi.rating === 'EXCELLENT' ? 'bg-emerald-950 text-emerald-300 border border-emerald-700' :
              liveSqi.rating === 'ADEQUATE' ? 'bg-blue-950 text-blue-300 border border-blue-700' :
              liveSqi.rating === 'DEGRADED' ? 'bg-amber-950 text-amber-300 border border-amber-700' :
              'bg-rose-950 text-rose-300 border border-rose-700'
            }`}>
              {liveSqi.rating}
            </span>
          </div>

          <div>
            <div className="flex items-baseline justify-between">
              <span className="text-3xl font-mono font-bold tabular-nums">{liveSqi.score}</span>
              <span className="text-[11px] text-slate-400 font-mono">0.00 – 1.00</span>
            </div>
            <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden mt-2">
              <div
                className={`h-full transition-all duration-300 ${
                  liveSqi.score >= 0.8 ? 'bg-emerald-500' :
                  liveSqi.score >= 0.6 ? 'bg-cyan-500' :
                  liveSqi.score >= 0.4 ? 'bg-amber-500' : 'bg-rose-500'
                }`}
                style={{ width: `${Math.round(liveSqi.score * 100)}%` }}
              />
            </div>
          </div>

          <div className="space-y-1.5 text-xs font-mono text-slate-300">
            <div className="flex justify-between">
              <span className="text-slate-400">1 - R_loss (Coverage)</span>
              <span>{Number((1 - liveSqi.rLoss).toFixed(2))}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">C_valid (Duration ratio)</span>
              <span>{liveSqi.cValid}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">S_stability (Gap penalty)</span>
              <span>{liveSqi.sStability}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Fragmentation (RQ2)</span>
              <span className="text-amber-300 tabular-nums">
                {liveSqi.fragmentationRatePerMin ?? 0}/min ({liveSqi.fragmentationRisk ?? 'LOW'})
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-800">
            <div className="bg-slate-900 p-2.5 rounded-xl border border-slate-800">
              <div className="text-[10px] text-slate-400">Total Gaps</div>
              <div className="text-xl font-mono font-bold mt-0.5 tabular-nums">{liveTelemetry.interruptionCount}</div>
            </div>
            <div className="bg-slate-900 p-2.5 rounded-xl border border-slate-800">
              <div className="text-[10px] text-slate-400">Longest Gap</div>
              <div className="text-xl font-mono font-bold mt-0.5 tabular-nums">{liveTelemetry.longestGap.toFixed(1)}s</div>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-800 text-[11px]">
            <span className="text-slate-400">
              {isSimulated ? 'Cursor Emulation' : 'MediaPipe 3D Iris'}
            </span>
            <button
              type="button"
              onClick={() => onToggleSimulated(!isSimulated)}
              className="text-cyan-400 hover:underline font-semibold"
            >
              {isSimulated ? 'Switch to Webcam' : 'Switch to Cursor'}
            </button>
          </div>
        </div>
      )}

      {/* Brief Auto-Fading Natural Viewing Guidance Toast */}
      {showGuidanceToast && (
        <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2.5 bg-slate-950/90 backdrop-blur-md px-4 py-2.5 rounded-xl border border-cyan-500/40 text-xs text-slate-200 shadow-2xl">
          <Eye className="w-4 h-4 text-cyan-400 shrink-0" />
          <span>
            <strong>Natural Viewing Mode:</strong> Watch the video normally — do not chase the gaze indicator.
          </span>
          <button
            type="button"
            onClick={() => setShowGuidanceToast(false)}
            className="text-slate-400 hover:text-white ml-1"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Cursor Emulation Indicator */}
      {isSimulated && (
        <div className="absolute bottom-5 left-4 z-30 flex items-center gap-2 bg-amber-950/85 backdrop-blur-md px-3 py-1.5 rounded-lg border border-amber-600/60 text-xs text-amber-200">
          <MousePointer className="w-3.5 h-3.5" />
          <span>Cursor Mode: Move mouse across full screen to direct gaze</span>
        </div>
      )}
    </div>
  );
};
