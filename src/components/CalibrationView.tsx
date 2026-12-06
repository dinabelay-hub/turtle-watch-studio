import React, { useState, useRef, useEffect } from 'react';
import { CalibrationTarget, GazePoint } from '../types';
import {
  Check,
  RefreshCw,
  Crosshair,
  ArrowRight,
  Eye,
  EyeOff,
  Maximize2,
  Minimize2,
  Zap,
  X,
  Sliders,
} from 'lucide-react';
import { CalibrationQuality, EyeTrackingEngineType } from '../services/eyeTracker';

interface CalibrationViewProps {
  mediaStream: MediaStream | null;
  onComplete: () => void;
  onSkip: () => void;
  onCancel: () => void;
  isSimulated: boolean;
  onToggleSimulated: (sim: boolean) => void;
  engineType: EyeTrackingEngineType;
  onChangeEngine: (engine: EyeTrackingEngineType) => void;
  onRecordPoint: (screenX: number, screenY: number) => void;
  onResetCalibration: () => void;
  calibrationQuality: CalibrationQuality;
  currentGaze: GazePoint | null;
  onOpenRealEye?: () => void;
  onAdjustSensitivity?: (factor: number) => void;
}

// Full-screen 9-point grid covering edges, corners, and center without colliding with the slim top toolbar
const DEFAULT_TARGETS: CalibrationTarget[] = [
  { id: 1, x: 6, y: 13, calibrated: false },
  { id: 2, x: 50, y: 13, calibrated: false },
  { id: 3, x: 94, y: 13, calibrated: false },
  { id: 4, x: 6, y: 50, calibrated: false },
  { id: 5, x: 50, y: 50, calibrated: false },
  { id: 6, x: 94, y: 50, calibrated: false },
  { id: 7, x: 6, y: 90, calibrated: false },
  { id: 8, x: 50, y: 90, calibrated: false },
  { id: 9, x: 94, y: 90, calibrated: false },
];

export const CalibrationView: React.FC<CalibrationViewProps> = ({
  mediaStream,
  onComplete,
  onSkip,
  onCancel,
  engineType,
  onChangeEngine,
  onRecordPoint,
  onResetCalibration,
  calibrationQuality,
  currentGaze,
  onOpenRealEye,
  onAdjustSensitivity,
}) => {
  const [targets, setTargets] = useState<CalibrationTarget[]>(DEFAULT_TARGETS);
  const [currentTargetIndex, setCurrentTargetIndex] = useState<number>(0);
  const [sensitivity, setSensitivity] = useState<number>(1.0);
  const [progressClicks, setProgressClicks] = useState<number>(0);
  const [showCameraDock, setShowCameraDock] = useState<boolean>(true);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(Boolean(document.fullscreenElement));
  const [calibrationDone, setCalibrationDone] = useState<boolean>(false);

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);

  // Sync native browser fullscreen state
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  // Bind live webcam stream to the preview dock video element without disturbing the tracker's capture element
  useEffect(() => {
    const vid = previewVideoRef.current;
    if (!vid) return;
    if (mediaStream && engineType !== 'simulated') {
      if (vid.srcObject !== mediaStream) {
        vid.srcObject = mediaStream;
        vid.play().catch(() => {});
      }
    } else {
      vid.srcObject = null;
    }
  }, [mediaStream, engineType, showCameraDock]);

  const toggleNativeFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Gracefully remain in fixed full-viewport mode if iframe blocks native fullscreen API
    }
  };

  const handleTargetClick = (target: CalibrationTarget, e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();

    // Use the exact geometric center of the target button in full-viewport coordinates
    const rect = e.currentTarget.getBoundingClientRect();
    const exactCenterX = rect.left + rect.width / 2;
    const exactCenterY = rect.top + rect.height / 2;

    onRecordPoint(exactCenterX, exactCenterY);

    const nextClicks = progressClicks + 1;
    setProgressClicks(nextClicks);

    if (nextClicks >= 2) {
      setTargets(prev =>
        prev.map(t => (t.id === target.id ? { ...t, calibrated: true } : t))
      );
      setProgressClicks(0);

      if (currentTargetIndex < targets.length - 1) {
        setCurrentTargetIndex(idx => idx + 1);
      } else {
        setCalibrationDone(true);
      }
    }
  };

  const handleReset = () => {
    onResetCalibration();
    setTargets(DEFAULT_TARGETS.map(t => ({ ...t, calibrated: false })));
    setCurrentTargetIndex(0);
    setProgressClicks(0);
    setCalibrationDone(false);
  };

  const calibratedCount = targets.filter(t => t.calibrated).length;

  return (
    <div
      data-re-aoi-name="Calibration-Arena"
      className="fixed inset-0 z-50 w-screen h-screen bg-[#0A120E] text-white overflow-hidden select-none"
    >
      {/* Subtle Full-Screen Spatial Reference Grid */}
      <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3 opacity-15">
        <div className="border-r border-b border-[#2EB872]/45" />
        <div className="border-r border-b border-[#2EB872]/45" />
        <div className="border-b border-[#2EB872]/45" />
        <div className="border-r border-b border-[#2EB872]/45" />
        <div className="border-r border-b border-[#2EB872]/45" />
        <div className="border-b border-[#2EB872]/45" />
        <div className="border-r border-[#2EB872]/45" />
        <div className="border-r border-[#2EB872]/45" />
        <div />
      </div>

      {/* Ultra-Slim Floating Top Bar (leaves all 9 full-screen targets completely unobstructed) */}
      <div className="absolute top-2 left-3 right-3 z-40 flex flex-wrap items-center justify-between gap-2 bg-[#101D16]/95 backdrop-blur-md px-3.5 py-2 rounded-xl border border-[#21382B] shadow-lg">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 rounded-lg bg-[#1E3E29] border border-[#2EB872]/40 text-[#34D399]">
            <Crosshair className="w-4 h-4" />
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold tracking-wide text-white">
              Turtle-Watch Studio Calibration
            </span>
            <span className="text-[11px] font-mono text-[#34D399]">
              {calibrationDone ? '9 / 9 COMPLETE' : `DOT ${currentTargetIndex + 1} / 9`}
            </span>
            <span className="hidden xl:inline text-[11px] text-slate-300">
              Keep your head comfortable, stare directly at the glowing target, and <strong className="text-[#34D399]">click it twice</strong>.
            </span>
          </div>
        </div>

        {/* Engine Switcher & Actions */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center p-0.5 bg-[#0A120E] rounded-lg border border-[#21382B] text-[11px] font-mono">
            <button
              type="button"
              onClick={() => onChangeEngine('mediapipe3d')}
              className={`px-2 py-1 rounded transition-colors ${
                engineType === 'mediapipe3d'
                  ? 'bg-[#3F7D35] text-white font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              MediaPipe 3D
            </button>
            <button
              type="button"
              onClick={() => onChangeEngine('webgazer')}
              className={`px-2 py-1 rounded transition-colors ${
                engineType === 'webgazer'
                  ? 'bg-[#3F7D35] text-white font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              WebGazer
            </button>
            <button
              type="button"
              onClick={() => onChangeEngine('irisVision')}
              className={`px-2 py-1 rounded transition-colors ${
                engineType === 'irisVision'
                  ? 'bg-[#3F7D35] text-white font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Dual-Iris
            </button>
            <button
              type="button"
              onClick={() => onChangeEngine('simulated')}
              className={`px-2 py-1 rounded transition-colors ${
                engineType === 'simulated'
                  ? 'bg-amber-600 text-white font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Cursor
            </button>
          </div>

          <button
            type="button"
            onClick={toggleNativeFullscreen}
            title={isFullscreen ? 'Exit native fullscreen' : 'Enter native browser fullscreen (Recommended)'}
            className={`flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border transition-colors ${
              isFullscreen
                ? 'bg-[#142D1B] text-[#34D399] border-[#3F7D35]'
                : 'bg-[#1E3E29] hover:bg-[#295238] text-white border-[#2EB872]/50'
            }`}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{isFullscreen ? 'Fullscreen Active' : 'Go Fullscreen'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowCameraDock(v => !v)}
            title="Toggle camera preview dock"
            className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:text-white bg-[#172A20] hover:bg-[#1F382B] rounded-lg border border-[#21382B] transition-colors"
          >
            {showCameraDock ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span className="hidden md:inline">{showCameraDock ? 'Hide Cam' : 'Show Cam'}</span>
          </button>

          <button
            type="button"
            onClick={handleReset}
            className="p-1.5 text-slate-400 hover:text-white bg-[#172A20] hover:bg-[#1F382B] rounded-lg border border-[#21382B] transition-colors"
            title="Reset calibration points"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          {onOpenRealEye && (
            <button
              type="button"
              onClick={onOpenRealEye}
              className="hidden lg:flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 bg-[#172A20] hover:bg-[#1F382B] rounded-lg border border-[#21382B] transition-colors"
            >
              <span>Sensors</span>
            </button>
          )}

          <button
            type="button"
            onClick={onSkip}
            className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-[#3F7D35] hover:bg-[#5A9E47] rounded-lg transition-colors"
          >
            <Zap className="w-3 h-3" />
            <span>Begin Task</span>
            <ArrowRight className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={onCancel}
            title="Exit calibration"
            className="p-1.5 text-slate-400 hover:text-rose-300 bg-[#172A20] hover:bg-[#1F382B] rounded-lg border border-[#21382B] transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* All 9 Full-Screen Calibration Targets */}
      {targets.map((target, idx) => {
        const isCurrent = idx === currentTargetIndex && !target.calibrated;
        return (
          <button
            key={target.id}
            type="button"
            onClick={e => handleTargetClick(target, e)}
            style={{
              left: `${target.x}%`,
              top: `${target.y}%`,
              transform: 'translate(-50%, -50%)',
            }}
            className={`absolute z-30 flex items-center justify-center rounded-full cursor-pointer transition-transform duration-150 active:scale-90 focus:outline-none ${
              target.calibrated
                ? 'w-9 h-9 bg-[#3F7D35]/30 border-2 border-[#34D399] text-[#34D399] hover:bg-[#3F7D35]/40'
                : isCurrent
                ? 'w-14 h-14 bg-[#34D399]/20 border-[3px] border-[#34D399] text-[#A7F3D0] shadow-[0_0_28px_rgba(52,211,153,0.75)]'
                : 'w-8 h-8 bg-[#101D16]/90 border border-[#21382B] text-slate-500 hover:border-[#2EB872] hover:text-slate-300'
            }`}
          >
            {target.calibrated ? (
              <Check className="w-4 h-4 stroke-[3]" />
            ) : isCurrent ? (
              <div className="relative flex items-center justify-center pointer-events-none">
                <div className="w-3.5 h-3.5 rounded-full bg-[#34D399] animate-ping absolute" />
                <div className="w-3 h-3 rounded-full bg-[#A7F3D0] relative" />
                <span className="absolute top-9 whitespace-nowrap text-[11px] font-mono font-bold text-[#A7F3D0] bg-[#0A120E]/95 px-2 py-0.5 rounded border border-[#34D399]/70 shadow-md">
                  Look & Click {progressClicks + 1}/2
                </span>
              </div>
            ) : (
              <span className="text-[11px] font-mono font-semibold">{target.id}</span>
            )}
          </button>
        );
      })}

      {/* Live Calibrated Full-Screen Gaze Reticle */}
      {currentGaze && currentGaze.valid && (
        <div
          className="fixed z-20 pointer-events-none transition-[left,top] duration-75"
          style={{
            left: `${currentGaze.x * 100}%`,
            top: `${currentGaze.y * 100}%`,
            transform: 'translate(-50%, -50%)',
          }}
        >
          <div className="w-8 h-8 rounded-full border-2 border-[#34D399] bg-[#34D399]/20 flex items-center justify-center shadow-[0_0_20px_rgba(52,211,153,0.75)]">
            <div className="w-2 h-2 rounded-full bg-[#A7F3D0]" />
          </div>
          <span className="absolute top-9 left-1/2 -translate-x-1/2 text-[9px] font-mono font-bold text-[#A7F3D0] whitespace-nowrap bg-[#0A120E]/90 px-1.5 py-0.5 rounded border border-[#2EB872]/60 tabular-nums">
            Gaze ({Math.round(currentGaze.x * 100)}%, {Math.round(currentGaze.y * 100)}%)
          </span>
        </div>
      )}

      {/* Calibration Verification Card after 9/9 dots */}
      {calibrationDone && (
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-40 w-full max-w-md bg-[#101D16]/95 backdrop-blur-lg border border-[#34D399]/60 rounded-2xl p-6 shadow-2xl text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-[#3F7D35]/30 border border-[#34D399] text-[#34D399] mx-auto flex items-center justify-center">
            <Check className="w-6 h-6 stroke-[3]" />
          </div>
          <div>
            <h3 className="text-base font-bold text-white">Full-Screen Calibration Complete</h3>
            <p className="text-xs text-slate-300 mt-1">
              Look toward each corner of your monitor right now to confirm the mint gaze reticle tracks your eyes smoothly.
            </p>
          </div>
          {calibrationQuality.meanErrorPct !== null && (
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-[#0A120E] border border-[#21382B] text-xs font-mono text-[#A7F3D0]">
              <span>Model Fit Error:</span>
              <strong className={calibrationQuality.meanErrorPct <= 8 ? 'text-[#34D399]' : 'text-amber-400'}>
                {calibrationQuality.meanErrorPct}% of screen
              </strong>
            </div>
          )}
          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleReset}
              className="flex-1 py-2.5 px-3 text-xs font-semibold text-slate-200 bg-[#172A20] hover:bg-[#1F382B] rounded-xl border border-[#21382B] transition-colors"
            >
              Recalibrate
            </button>
            <button
              type="button"
              onClick={onComplete}
              className="flex-1 py-2.5 px-3 text-xs font-bold text-white bg-[#3F7D35] hover:bg-[#5A9E47] rounded-xl transition-colors shadow-md flex items-center justify-center gap-1.5"
            >
              <span>Begin Full-Screen Task</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Collapsible Mini Camera & Iris Verification Dock (sits cleanly in open space between grid dots) */}
      {showCameraDock && (
        <div className="absolute right-[12%] bottom-[16%] z-35 w-56 bg-slate-900/90 backdrop-blur-md rounded-xl border border-slate-700/80 p-3 shadow-2xl space-y-2.5">
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className="text-slate-300 flex items-center gap-1.5 font-semibold">
              <span className={`w-2 h-2 rounded-full ${currentGaze?.valid ? 'bg-emerald-400' : 'bg-rose-400 animate-ping'}`} />
              {currentGaze?.valid ? '3D Pupils Locked' : 'Searching Eyes'}
            </span>
            <button
              type="button"
              onClick={() => setShowCameraDock(false)}
              className="text-slate-400 hover:text-white"
              title="Minimize camera preview"
            >
              <X className="w-3 h-3" />
            </button>
          </div>

          <div className="relative aspect-video w-full bg-black rounded-lg overflow-hidden border border-slate-800 flex items-center justify-center">
            <video
              ref={previewVideoRef}
              playsInline
              muted
              autoPlay
              className={`w-full h-full object-cover scale-x-[-1] ${engineType === 'simulated' ? 'hidden' : 'block'}`}
            />
            {engineType === 'simulated' && (
              <span className="text-[10px] text-slate-400 font-mono">Cursor Mode Active</span>
            )}
            {engineType !== 'simulated' && currentGaze?.yawDeg !== undefined && (
              <div className="absolute bottom-1 left-1 right-1 bg-black/75 px-1.5 py-0.5 rounded text-[9px] font-mono text-cyan-300 flex justify-between">
                <span>Yaw {currentGaze.yawDeg}°</span>
                <span>Pitch {currentGaze.pitchDeg}°</span>
              </div>
            )}
          </div>

          {/* Sensitivity Slider */}
          <div className="space-y-1">
            <div className="flex justify-between items-center text-[10px] font-mono text-slate-400">
              <span className="flex items-center gap-1">
                <Sliders className="w-3 h-3 text-cyan-400" />
                Range Gain
              </span>
              <span className="text-cyan-300 font-bold">{sensitivity.toFixed(1)}x</span>
            </div>
            <input
              type="range"
              min="0.6"
              max="2.0"
              step="0.1"
              value={sensitivity}
              onChange={e => {
                const val = parseFloat(e.target.value);
                setSensitivity(val);
                onAdjustSensitivity?.(val);
              }}
              className="w-full accent-cyan-500 h-1 bg-slate-800 rounded-lg cursor-pointer"
            />
          </div>

          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 pt-1 border-t border-slate-800">
            <span>Samples: {calibrationQuality.sampleCount}</span>
            <span>{calibratedCount}/9 Points</span>
          </div>
        </div>
      )}
    </div>
  );
};
