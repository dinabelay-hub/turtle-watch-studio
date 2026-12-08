import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  GazePoint,
  InterruptionEvent,
  SignalQualityIndex,
  BehavioralTaskMetrics,
  RobotsBlockRecord,
} from '../types';
import { calculateSQI } from '../services/featureExtractor';
import {
  Eye,
  Flame,
  Layers,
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

interface AttentionRobotsTaskProps {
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
    keepFullscreenOnComplete?: boolean;
    finishLabel?: string;
  };
}

type RobotVariant = 'target' | 'one-arm' | 'one-leg' | 'inverted';

interface RobotCell {
  id: string;
  row: number;
  col: number;
  variant: RobotVariant;
  isTarget: boolean;
  clicked: boolean;
  clickTimeMs?: number;
}

type GridPreset = 'demo' | 'balladeer';

const PRESET_CONFIG: Record<
  GridPreset,
  { label: string; rows: number; cols: number; secondsPerRow: number; summary: string }
> = {
  demo: {
    label: 'Quick Demo (6 × 14)',
    rows: 6,
    cols: 14,
    secondsPerRow: 15,
    summary: '6 rows · 14 robots/row · 15s per row (~90s total)',
  },
  balladeer: {
    label: 'Full BALLADEER (14 × 20)',
    rows: 14,
    cols: 20,
    secondsPerRow: 20,
    summary: '14 rows · 20 robots/row · 20s per row (~4m 40s, mapped to 14×47 ROI grid)',
  },
};

// Crisp geometric SVG robot sprite for unambiguous visual search discrimination
const RobotGlyph: React.FC<{
  variant: RobotVariant;
  selected?: boolean;
  size?: number;
}> = ({ variant, selected, size = 34 }) => {
  const isInverted = variant === 'inverted';
  const hasLeftArm = true;
  const hasRightArm = variant !== 'one-arm';
  const hasLeftLeg = true;
  const hasRightLeg = variant !== 'one-leg';

  const strokeColor = selected ? '#06B6D4' : '#CBD5E1';
  const bodyFill = selected ? 'rgba(6, 182, 212, 0.22)' : 'rgba(30, 41, 59, 0.9)';
  const eyeColor = selected ? '#22D3EE' : '#94A3B8';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      className="select-none pointer-events-none"
      style={{ transform: isInverted ? 'rotate(180deg)' : undefined }}
      aria-hidden="true"
    >
      {/* Antenna */}
      <line x1="20" y1="3" x2="20" y2="8" stroke={strokeColor} strokeWidth="2" strokeLinecap="round" />
      <circle cx="20" cy="3" r="1.8" fill={selected ? '#22D3EE' : '#38BDF8'} />

      {/* Head */}
      <rect
        x="13"
        y="8"
        width="14"
        height="9"
        rx="2"
        fill={bodyFill}
        stroke={strokeColor}
        strokeWidth="1.8"
      />
      <circle cx="17" cy="12.5" r="1.4" fill={eyeColor} />
      <circle cx="23" cy="12.5" r="1.4" fill={eyeColor} />

      {/* Torso */}
      <rect
        x="12"
        y="18"
        width="16"
        height="11"
        rx="2"
        fill={bodyFill}
        stroke={strokeColor}
        strokeWidth="1.8"
      />
      <line x1="16" y1="23.5" x2="24" y2="23.5" stroke={eyeColor} strokeWidth="1.5" strokeLinecap="round" />

      {/* Arms */}
      {hasLeftArm && (
        <line x1="6" y1="21" x2="12" y2="21" stroke={strokeColor} strokeWidth="2.4" strokeLinecap="round" />
      )}
      {hasRightArm && (
        <line x1="28" y1="21" x2="34" y2="21" stroke={strokeColor} strokeWidth="2.4" strokeLinecap="round" />
      )}

      {/* Legs */}
      {hasLeftLeg && (
        <line x1="16" y1="29" x2="16" y2="36" stroke={strokeColor} strokeWidth="2.4" strokeLinecap="round" />
      )}
      {hasRightLeg && (
        <line x1="24" y1="29" x2="24" y2="36" stroke={strokeColor} strokeWidth="2.4" strokeLinecap="round" />
      )}
    </svg>
  );
};

function generateRobotGrid(rows: number, cols: number): RobotCell[][] {
  const distractors: RobotVariant[] = ['one-arm', 'one-leg', 'inverted'];
  const grid: RobotCell[][] = [];

  for (let r = 0; r < rows; r++) {
    const rowCells: RobotCell[] = [];
    // Ensure 28-35% targets per row (BALLADEER d2-style search density)
    for (let c = 0; c < cols; c++) {
      const roll = Math.random();
      const isTarget = roll < 0.30;
      const variant: RobotVariant = isTarget
        ? 'target'
        : distractors[Math.floor(Math.random() * distractors.length)];
      rowCells.push({
        id: `r${r}-c${c}`,
        row: r,
        col: c,
        variant,
        isTarget,
        clicked: false,
      });
    }
    // Guarantee at least 2 targets per row
    if (rowCells.filter(c => c.isTarget).length < 2) {
      rowCells[1].variant = 'target';
      rowCells[1].isTarget = true;
      rowCells[Math.floor(cols / 2)].variant = 'target';
      rowCells[Math.floor(cols / 2)].isTarget = true;
    }
    grid.push(rowCells);
  }
  return grid;
}

function playBeep(freq: number, durationMs: number, volume = 0.08) {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + durationMs / 1000);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + durationMs / 1000);
  } catch {
    // Ignore autoplay restriction errors
  }
}

export const AttentionRobotsTask: React.FC<AttentionRobotsTaskProps> = ({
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
  const [preset, setPreset] = useState<GridPreset>('demo');
  const config = PRESET_CONFIG[preset];

  const [grid, setGrid] = useState<RobotCell[][]>(() => generateRobotGrid(config.rows, config.cols));
  const [activeRow, setActiveRow] = useState<number>(0);
  const [rowCountdown, setRowCountdown] = useState<number>(config.secondsPerRow);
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
  const [clickTimestamps, setClickTimestamps] = useState<number[]>([]);

  // HUD & Visualization state
  const [showCrosshair, setShowCrosshair] = useState<boolean>(true);
  const [showHeatmap, setShowHeatmap] = useState<boolean>(false);
  const [showScanpath, setShowScanpath] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [showMetricsDrawer, setShowMetricsDrawer] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(Boolean(document.fullscreenElement));
  const [viewportTick, setViewportTick] = useState<number>(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lastSampleTimeRef = useRef<number>(Date.now());
  const inGapRef = useRef<boolean>(false);
  const gapStartRef = useRef<number>(0);
  const taskStartMsRef = useRef<number>(Date.now());
  const finishedRef = useRef<boolean>(false);

  // High-frequency gaze & timing refs (prevents per-frame setState cascades inside useEffect)
  const gazeHistoryRef = useRef<GazePoint[]>([]);
  const validGazeSecondsRef = useRef<number>(0);
  const interruptionsRef = useRef<InterruptionEvent[]>([]);
  const longestGapRef = useRef<number>(0);
  const sessionTimeRef = useRef<number>(0);
  const activeRowRef = useRef<number>(0);
  const rowCountdownRef = useRef<number>(config.secondsPerRow);

  // Regenerate grid when preset changes during briefing
  const handleSelectPreset = (next: GridPreset) => {
    setPreset(next);
    const cfg = PRESET_CONFIG[next];
    setGrid(generateRobotGrid(cfg.rows, cfg.cols));
    setRowCountdown(cfg.secondsPerRow);
    rowCountdownRef.current = cfg.secondsPerRow;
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

  const toggleNativeFullscreen = async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch {
      // Ignore iframe restriction
    }
  };

  const exitFullscreenSafe = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
    } catch {
      // Ignore
    }
  };

  // Compute exact BALLADEER 4-block behavioral features & maxBots per row without silent zero-filling
  const computeBehavioralMetrics = useCallback(
    (completedRowsCount: number): BehavioralTaskMetrics => {
      const evaluatedRows = Math.max(1, Math.min(grid.length, completedRowsCount));
      let hits = 0;
      let totalTargets = 0;
      let commissions = 0;
      let omissions = 0;

      // Per-row furthest processed robot index (maxBots) and block partitioning
      const robotsMaxBots: number[] = [];
      const rowStats: Array<{ processed: number; omissions: number; commissions: number }> = [];

      for (let r = 0; r < evaluatedRows; r++) {
        let rowOmissions = 0;
        let rowCommissions = 0;
        let furthestClickedCol = -1;

        for (let c = 0; c < grid[r].length; c++) {
          const cell = grid[r][c];
          if (cell.clicked && c > furthestClickedCol) {
            furthestClickedCol = c;
          }
          if (cell.isTarget) {
            totalTargets++;
            if (cell.clicked) hits++;
            else {
              omissions++;
              rowOmissions++;
            }
          } else if (cell.clicked) {
            commissions++;
            rowCommissions++;
          }
        }

        const processedInRow = furthestClickedCol >= 0 ? furthestClickedCol + 1 : 0;
        robotsMaxBots.push(processedInRow);
        rowStats.push({
          processed: processedInRow,
          omissions: rowOmissions,
          commissions: rowCommissions,
        });
      }

      // Partition evaluated rows into canonical 4 BALLADEER blocks (b1..b4) only when >= 4 rows exist
      const robotsBlocks: RobotsBlockRecord[] = [];
      if (evaluatedRows >= 4) {
        const blockRanges: Array<[number, number]> =
          grid.length === 14
            ? [
                [0, 4],   // Block 1: rows 0..3
                [4, 7],   // Block 2: rows 4..6
                [7, 11],  // Block 3: rows 7..10
                [11, 14], // Block 4: rows 11..13
              ]
            : [
                [0, Math.floor(evaluatedRows * 0.25)],
                [Math.floor(evaluatedRows * 0.25), Math.floor(evaluatedRows * 0.5)],
                [Math.floor(evaluatedRows * 0.5), Math.floor(evaluatedRows * 0.75)],
                [Math.floor(evaluatedRows * 0.75), evaluatedRows],
              ];

        blockRanges.forEach(([startR, endR], idx) => {
          const actualEnd = Math.min(evaluatedRows, endR);
          if (actualEnd <= startR) return;
          const slice = rowStats.slice(startR, actualEnd);
          if (slice.length === 0) return;
          const meanSpeed = slice.reduce((acc, s) => acc + s.processed, 0) / slice.length;
          const blockOm = slice.reduce((acc, s) => acc + s.omissions, 0);
          const blockCom = slice.reduce((acc, s) => acc + s.commissions, 0);
          robotsBlocks.push({
            block: (idx + 1) as 1 | 2 | 3 | 4,
            speed: Number(meanSpeed.toFixed(4)),
            omissions: blockOm,
            commissions: blockCom,
          });
        });
      }

      const denom = Math.max(1, totalTargets + commissions);
      const accuracyPct = Number(((hits / denom) * 100).toFixed(1));

      // Compute block speed SD (ddof=1) matching feature_extraction.py beh_rb_speed_sd when 4 blocks exist
      let speedSdSeconds: number | undefined;
      if (robotsBlocks.length === 4) {
        const speeds = robotsBlocks.map(b => b.speed);
        const meanSpd = speeds.reduce((a, b) => a + b, 0) / 4;
        const varSpd = speeds.reduce((acc, v) => acc + Math.pow(v - meanSpd, 2), 0) / 3;
        speedSdSeconds = Number(Math.sqrt(varSpd).toFixed(3));
      }

      const intervalsSec: number[] = [];
      for (let i = 1; i < clickTimestamps.length; i++) {
        const delta = (clickTimestamps[i] - clickTimestamps[i - 1]) / 1000;
        if (delta > 0.08 && delta < 15) intervalsSec.push(delta);
      }
      const meanInterSec =
        intervalsSec.length > 0
          ? intervalsSec.reduce((a, b) => a + b, 0) / intervalsSec.length
          : undefined;

      return {
        taskType: 'attention-robots',
        hits,
        totalTargets,
        commissions,
        omissions,
        accuracyPct,
        rowsCompleted: evaluatedRows,
        totalRows: grid.length,
        speedSdSeconds,
        meanInterClickMs: meanInterSec !== undefined ? Math.round(meanInterSec * 1000) : undefined,
        robotsBlocks,
        robotsMaxBots,
        abbreviatedDemo: preset === 'demo',
      };
    },
    [grid, clickTimestamps, preset]
  );

  const finalizeSession = useCallback(
    async (completedRowsCount: number) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      if (!batteryStage?.keepFullscreenOnComplete) {
        await exitFullscreenSafe();
      }
      const dur = Math.max(1, sessionTimeRef.current);
      const validSec = validGazeSecondsRef.current;
      const maxGap = longestGapRef.current;
      const gaps = [...interruptionsRef.current];
      const nominalDurationSeconds = preset === 'balladeer' ? 279 : config.rows * config.secondsPerRow;
      const sqi = calculateSQI(dur, validSec, maxGap, gaps, nominalDurationSeconds);
      const behavioralMetrics = computeBehavioralMetrics(completedRowsCount);
      onFinishSession({
        gazePoints: [...gazeHistoryRef.current],
        interruptions: gaps,
        durationSeconds: dur,
        validGazeSeconds: validSec,
        sqi,
        behavioralMetrics,
        nominalDurationSeconds,
        abbreviatedDemo: preset === 'demo',
      });
    },
    [
      computeBehavioralMetrics,
      onFinishSession,
      batteryStage?.keepFullscreenOnComplete,
      preset,
      config.rows,
      config.secondsPerRow,
    ]
  );

  const finalizeSessionRef = useRef(finalizeSession);
  useEffect(() => {
    finalizeSessionRef.current = finalizeSession;
  }, [finalizeSession]);

  // Master 1-second session, row-pacing, and HUD telemetry sync timer (flat sibling updates, zero nested setState)
  useEffect(() => {
    if (phase !== 'RUNNING') return;
    const interval = setInterval(() => {
      sessionTimeRef.current += 1;
      const nextSessionTime = sessionTimeRef.current;
      setSessionTime(nextSessionTime);

      const nextSqi = calculateSQI(
        Math.max(1, nextSessionTime),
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

      if (rowCountdownRef.current <= 1) {
        const nextRow = activeRowRef.current + 1;
        if (nextRow >= config.rows) {
          rowCountdownRef.current = 0;
          setRowCountdown(0);
          setTimeout(() => finalizeSessionRef.current(config.rows), 150);
        } else {
          activeRowRef.current = nextRow;
          rowCountdownRef.current = config.secondsPerRow;
          setActiveRow(nextRow);
          setRowCountdown(config.secondsPerRow);
          if (!isMuted) playBeep(660, 140, 0.08);
        }
      } else {
        rowCountdownRef.current -= 1;
        setRowCountdown(rowCountdownRef.current);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [phase, config.rows, config.secondsPerRow, isMuted]);

  // Real-time gaze capture mapped onto BALLADEER virtual 14x47 ROI coordinates (ref-only, zero per-frame setState)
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
            reason: isSimulated ? 'Simulated saccade / gap' : 'Ocular tracking loss / blink',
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

    // Map full-screen normalized (x, y) to BALLADEER 14-row × 47-col virtual grid ROI
    let roiRow = Math.min(13, Math.max(0, Math.floor(currentGaze.y * 14)));
    let roiCol = Math.min(46, Math.max(0, Math.floor(currentGaze.x * 47)));

    if (gridRef.current && containerRef.current) {
      const cRect = containerRef.current.getBoundingClientRect();
      const gRect = gridRef.current.getBoundingClientRect();
      const px = currentGaze.x * cRect.width;
      const py = currentGaze.y * cRect.height;
      const relX = (px - gRect.left) / Math.max(1, gRect.width);
      const relY = (py - gRect.top) / Math.max(1, gRect.height);
      roiCol = Math.min(46, Math.max(0, Math.floor(relX * 47)));
      roiRow = Math.min(13, Math.max(0, Math.floor(relY * 14)));
    }

    const pt: GazePoint = {
      ...currentGaze,
      t: now - taskStartMsRef.current,
      videoTime: (now - taskStartMsRef.current) / 1000,
      roiRow,
      roiCol,
    };

    const history = gazeHistoryRef.current;
    history.push(pt);
    if (history.length > 25000) {
      history.shift();
    }
  }, [currentGaze, phase, isSimulated]);

  // Render full-screen gaze overlay canvas (crosshair + optional ROI heatmap + scanpath)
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

    const history = gazeHistoryRef.current;
    const validPts = showHeatmap || showScanpath ? history.filter(p => p.valid) : [];

    if (showHeatmap && validPts.length > 3) {
      const recent = validPts.slice(-300);
      recent.forEach((p, idx) => {
        if (idx % 3 !== 0) return;
        const hx = p.x * width;
        const hy = p.y * height;
        const grad = ctx.createRadialGradient(hx, hy, 0, hx, hy, 42);
        grad.addColorStop(0, 'rgba(245, 158, 11, 0.24)');
        grad.addColorStop(0.5, 'rgba(6, 182, 212, 0.12)');
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(hx, hy, 42, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    if (showScanpath && validPts.length > 4) {
      const tail = validPts.slice(-40);
      ctx.strokeStyle = 'rgba(6, 182, 212, 0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      tail.forEach((p, idx) => {
        const px = p.x * width;
        const py = p.y * height;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }

    if (showCrosshair && currentGaze && phase === 'RUNNING') {
      const gx = currentGaze.x * width;
      const gy = currentGaze.y * height;
      ctx.strokeStyle = currentGaze.valid ? 'rgba(6, 182, 212, 0.85)' : 'rgba(244, 63, 94, 0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(gx, gy, 15, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = currentGaze.valid ? '#22D3EE' : '#F43F5E';
      ctx.beginPath();
      ctx.arc(gx, gy, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [currentGaze, showCrosshair, showHeatmap, showScanpath, phase, viewportTick]);

  const handleCellClick = (rowIdx: number, colIdx: number) => {
    if (phase !== 'RUNNING') return;
    const now = Date.now();
    setClickTimestamps(prev => [...prev, now]);
    setGrid(prev =>
      prev.map((row, r) =>
        r !== rowIdx
          ? row
          : row.map((cell, c) =>
              c !== colIdx
                ? cell
                : { ...cell, clicked: !cell.clicked, clickTimeMs: now - taskStartMsRef.current }
            )
      )
    );
    if (!isMuted) playBeep(520, 45, 0.04);
  };

  const handleNextRowNow = () => {
    if (activeRowRef.current + 1 >= config.rows) {
      finalizeSession(config.rows);
      return;
    }
    if (!isMuted) playBeep(660, 110, 0.07);
    const nextRow = activeRowRef.current + 1;
    activeRowRef.current = nextRow;
    rowCountdownRef.current = config.secondsPerRow;
    setActiveRow(nextRow);
    setRowCountdown(config.secondsPerRow);
  };

  const handleStartTask = () => {
    taskStartMsRef.current = Date.now();
    lastSampleTimeRef.current = Date.now();
    finishedRef.current = false;
    gazeHistoryRef.current = [];
    validGazeSecondsRef.current = 0;
    interruptionsRef.current = [];
    longestGapRef.current = 0;
    sessionTimeRef.current = 0;
    activeRowRef.current = 0;
    rowCountdownRef.current = config.secondsPerRow;
    inGapRef.current = false;
    setSessionTime(0);
    setActiveRow(0);
    setRowCountdown(config.secondsPerRow);
    setLiveTelemetry({
      validGazeSeconds: 0,
      interruptionCount: 0,
      longestGap: 0,
      sqi: calculateSQI(1, 0, 0, []),
    });
    onRecordingStart?.();
    setPhase('RUNNING');
    if (!isMuted) playBeep(740, 120, 0.08);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    onSimulateMouseMove?.(
      (e.clientX - rect.left) / rect.width,
      (e.clientY - rect.top) / rect.height
    );
  };

  const liveStats = useMemo(() => {
    let hits = 0;
    let commissions = 0;
    for (const row of grid) {
      for (const cell of row) {
        if (cell.clicked) {
          if (cell.isTarget) hits++;
          else commissions++;
        }
      }
    }
    return { hits, commissions };
  }, [grid]);

  const liveSqi = liveTelemetry.sqi;
  const validPercent =
    sessionTime > 0 ? Math.min(100, Math.round((liveTelemetry.validGazeSeconds / sessionTime) * 100)) : 100;

  return (
    <div
      ref={containerRef}
      data-re-aoi-name="Attention-Robots-Arena"
      onMouseMove={handleMouseMove}
      className="fixed inset-0 z-50 w-screen h-screen bg-slate-950 text-slate-100 flex flex-col overflow-hidden select-none"
    >
      {/* Full-Screen 1:1 Gaze Overlay Canvas */}
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full pointer-events-none z-20"
      />

      {/* Top Precision Telemetry Ribbon */}
      <header className="relative z-30 h-14 px-4 bg-slate-900/95 border-b border-slate-800 flex items-center justify-between gap-4 shrink-0">
        {/* Left: Task Identity & Live Telemetry */}
        <div className="flex items-center gap-3 text-xs font-mono min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              currentGaze?.valid ? 'bg-emerald-400' : 'bg-rose-500'
            }`}
          />
          <span className="font-sans font-semibold text-white whitespace-nowrap">
            {batteryStage
              ? `Stage ${batteryStage.current}/${batteryStage.total} · Attention Robots`
              : 'Attention Robots'}
          </span>
          {phase === 'RUNNING' && hardwareStatus && <span className="text-emerald-300 hidden lg:inline text-[10px] whitespace-nowrap">{hardwareStatus}</span>}
          <span className="text-slate-600 hidden sm:inline">/</span>
          <span className="text-slate-400 hidden sm:inline tabular-nums">{participantId}</span>
          <span className="text-slate-600">|</span>
          <span className="flex items-center gap-1 text-cyan-300 tabular-nums">
            <Activity className="w-3.5 h-3.5" />
            Row {activeRow + 1}/{config.rows}
          </span>
          <span className="text-slate-600">|</span>
          <span className="text-amber-300 tabular-nums font-semibold">
            {rowCountdown}s left
          </span>
          <span className="text-slate-600 hidden md:inline">|</span>
          <span className="text-slate-300 hidden md:inline tabular-nums">
            SQI {liveSqi.score} · {validPercent}% Valid
          </span>
        </div>

        {/* Right: Single-Line Controls */}
        <div className="flex items-center gap-1.5 text-xs shrink-0">
          <button
            type="button"
            onClick={() => setIsMuted(m => !m)}
            className={`p-1.5 rounded-lg border transition-colors ${
              !isMuted
                ? 'bg-slate-800 border-slate-700 text-cyan-300'
                : 'bg-slate-900 border-slate-800 text-slate-500'
            }`}
            title={isMuted ? 'Unmute audio cues' : 'Mute audio cues'}
          >
            {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => setShowCrosshair(v => !v)}
            className={`px-2 py-1 rounded-lg border transition-colors whitespace-nowrap ${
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
            className={`px-2 py-1 rounded-lg border transition-colors whitespace-nowrap hidden sm:inline-flex items-center gap-1 ${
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
            onClick={() => setShowScanpath(v => !v)}
            className={`px-2 py-1 rounded-lg border transition-colors whitespace-nowrap hidden lg:inline-flex items-center gap-1 ${
              showScanpath
                ? 'bg-cyan-950 border-cyan-600 text-cyan-200'
                : 'bg-slate-900 border-slate-800 text-slate-400'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Path
          </button>
          <button
            type="button"
            onClick={() => setShowMetricsDrawer(v => !v)}
            className={`px-2 py-1 rounded-lg border transition-colors whitespace-nowrap ${
              showMetricsDrawer
                ? 'bg-slate-700 border-slate-600 text-white'
                : 'bg-slate-900 border-slate-800 text-slate-300'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5 inline mr-1" />
            SQI
          </button>
          <button
            type="button"
            onClick={toggleNativeFullscreen}
            className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white"
            title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>

          {phase === 'RUNNING' && (
            <button
              type="button"
              onClick={() => finalizeSession(activeRow + 1)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-semibold transition-colors whitespace-nowrap"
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

      {/* Pre-Start Briefing Overlay */}
      {phase === 'BRIEFING' ? (
        <div className="flex-1 flex items-center justify-center p-6 overflow-y-auto">
          <div className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl p-8 space-y-6">
            <div>
              <div className="text-xs font-mono text-cyan-400">
                BALLADEER Task 1 · Visual Cancellation & Sustained Search
              </div>
              <h2 className="text-2xl font-bold text-white mt-1">
                Attention Robots Protocol
              </h2>
              <p className="text-sm text-slate-400 mt-2 leading-relaxed">
                Scan the highlighted row from left to right and click every <strong className="text-white">upright robot with 2 arms and 2 legs</strong>. Ignore distractors missing an arm, missing a leg, or turned upside down. An audio cue advances you to the next row.
              </p>
            </div>

            {/* Visual Target vs Distractor Legend */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
              <div className="p-4 rounded-xl bg-cyan-950/40 border border-cyan-500/50 flex flex-col items-center gap-2 text-center">
                <RobotGlyph variant="target" selected size={44} />
                <div className="text-xs font-semibold text-cyan-300">Click Target</div>
                <div className="text-[11px] text-slate-400">Upright · 2 arms · 2 legs</div>
              </div>
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex flex-col items-center gap-2 text-center">
                <RobotGlyph variant="one-arm" size={44} />
                <div className="text-xs font-semibold text-slate-300">Ignore</div>
                <div className="text-[11px] text-slate-500">Only 1 arm</div>
              </div>
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex flex-col items-center gap-2 text-center">
                <RobotGlyph variant="one-leg" size={44} />
                <div className="text-xs font-semibold text-slate-300">Ignore</div>
                <div className="text-[11px] text-slate-500">Only 1 leg</div>
              </div>
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex flex-col items-center gap-2 text-center">
                <RobotGlyph variant="inverted" size={44} />
                <div className="text-xs font-semibold text-slate-300">Ignore</div>
                <div className="text-[11px] text-slate-500">Upside down</div>
              </div>
            </div>

            {/* Preset Switcher */}
            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-300">Grid Session Length</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(['demo', 'balladeer'] as GridPreset[]).map(key => (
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
                    <div className="text-xs font-semibold">{PRESET_CONFIG[key].label}</div>
                    <div className="text-[11px] text-slate-400 mt-1">{PRESET_CONFIG[key].summary}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-800">
              <div className="text-xs text-slate-400 font-mono">
                Outputs: et_row_sd · et_dwell_cv · beh_rb_speed_sd · commissions
              </div>
              <button
                type="button"
                onClick={handleStartTask}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <Play className="w-4 h-4" />
                <span>Start Attention Robots</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Active Full-Screen Robot Grid Arena */
        <div className="flex-1 flex flex-col px-4 py-3 overflow-hidden relative z-10">
          {/* Compact Rule Reminder Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-2.5 text-xs text-slate-400 shrink-0">
            <div className="flex items-center gap-2.5">
              <span className="text-slate-200 font-medium">
                Rule: Click UPRIGHT robots with 2 arms & 2 legs on Row {activeRow + 1}
              </span>
              <span className="text-slate-600">·</span>
              <span className="font-mono tabular-nums text-cyan-300">
                Selected: {liveStats.hits + liveStats.commissions}
              </span>
            </div>
            <button
              type="button"
              onClick={handleNextRowNow}
              className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium transition-colors whitespace-nowrap"
            >
              {activeRow + 1 >= config.rows ? 'Finish Last Row' : `Advance to Row ${activeRow + 2}`}
            </button>
          </div>

          {/* Interactive Robot Grid */}
          <div
            ref={gridRef}
            data-re-aoi-name="Attention-Robots-Grid"
            className="flex-1 flex flex-col justify-between gap-1.5 overflow-y-auto pr-1"
          >
            {grid.map((row, rIdx) => {
              const isActive = rIdx === activeRow;
              const isPast = rIdx < activeRow;
              return (
                <div
                  key={rIdx}
                  className={`flex items-center gap-2 px-2.5 py-1 rounded-xl border transition-colors ${
                    isActive
                      ? 'bg-slate-900 border-cyan-500/70'
                      : isPast
                        ? 'bg-slate-950/60 border-slate-900 opacity-45'
                        : 'bg-slate-950/80 border-slate-900 opacity-70'
                  }`}
                >
                  <div
                    className={`w-8 text-center font-mono text-xs tabular-nums shrink-0 ${
                      isActive ? 'text-cyan-400 font-bold' : 'text-slate-600'
                    }`}
                  >
                    R{String(rIdx + 1).padStart(2, '0')}
                  </div>

                  <div
                    className="flex-1 grid gap-1"
                    style={{ gridTemplateColumns: `repeat(${config.cols}, minmax(0, 1fr))` }}
                  >
                    {row.map((cell, cIdx) => (
                      <button
                        key={cell.id}
                        type="button"
                        onClick={() => handleCellClick(rIdx, cIdx)}
                        className={`flex items-center justify-center rounded-lg border transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                          preset === 'demo' ? 'min-h-[46px] p-1' : 'min-h-[34px] p-0.5'
                        } ${
                          cell.clicked
                            ? 'bg-cyan-950/70 border-cyan-400 scale-95'
                            : isActive
                              ? 'bg-slate-900/90 border-slate-800 hover:border-slate-600'
                              : 'bg-slate-950 border-slate-900 hover:border-slate-800'
                        }`}
                        aria-label={`Row ${rIdx + 1} Column ${cIdx + 1} robot`}
                      >
                        <RobotGlyph
                          variant={cell.variant}
                          selected={cell.clicked}
                          size={preset === 'demo' ? 36 : 26}
                        />
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Collapsible SQI & RQ2 Fragmentation Drawer */}
      {showMetricsDrawer && (
        <div className="absolute top-16 right-4 z-40 w-80 bg-slate-900/95 backdrop-blur-md text-white p-5 rounded-2xl border border-slate-700 shadow-2xl space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
            <div>
              <div className="text-xs font-mono text-slate-400">Signal Quality & Fragmentation</div>
              <div className="text-[11px] text-slate-500">Age {participantAge} · ROI 14×47 Mapping</div>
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

          <div className="space-y-1.5 text-xs font-mono text-slate-300">
            <div className="flex justify-between">
              <span className="text-slate-400">Valid Gaze Coverage</span>
              <span className="tabular-nums">{validPercent}%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Total Gaps (&gt;0.10s)</span>
              <span className="tabular-nums">{liveTelemetry.interruptionCount}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Longest Gap</span>
              <span className="tabular-nums">{liveTelemetry.longestGap.toFixed(1)}s</span>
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
          <span>Cursor Mode: Mouse coordinates record ROI gaze</span>
        </div>
      )}
    </div>
  );
};
