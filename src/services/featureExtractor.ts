import {
  GazePoint,
  InterruptionEvent,
  SignalQualityIndex,
  ExtractedFeatures,
  BehavioralTaskMetrics,
  TaskProtocol,
} from '../types';

/**
 * Calculates Signal Quality Index (SQI) per original feature_extraction.py quality_features():
 * SQI = (1/3) * q_valid_ratio + (1/3) * q_completion + (1/3) * s_stability
 *  - q_valid_ratio = min(valid_s / nominal_s, 1.0) = 1 - R_loss
 *  - q_completion  = min(reached_s / nominal_s, 1.0)
 *  - s_stability   = 1 - min(longest_gap_s / 60.0, 1.0)
 * Uses original BALLADEER 0.10s interruption threshold (GAP_S = 0.10).
 * Authoritative ML-ready SQI & features are computed server-side via ml-service/feature_extraction.py.
 */
export function calculateSQI(
  totalDurationSeconds: number,
  validGazeSeconds: number,
  longestGapSeconds: number,
  interruptions: InterruptionEvent[] = [],
  nominalDurationSeconds?: number
): SignalQualityIndex {
  const safeTotal = Math.max(1, totalDurationSeconds);
  const nominal = Math.max(1, nominalDurationSeconds ?? safeTotal);
  const validRatio = Math.max(0, Math.min(1, validGazeSeconds / nominal));
  const rLoss = Math.max(0, Math.min(1, 1 - validRatio));
  const cValid = Math.max(0, Math.min(1, safeTotal / nominal));
  const sStability = Math.max(0, Math.min(1, 1 - Math.min(longestGapSeconds / 60, 1)));

  const score = Number(((1 / 3) * validRatio + (1 / 3) * cValid + (1 / 3) * sStability).toFixed(3));

  let rating: SignalQualityIndex['rating'] = 'UNRELIABLE';
  if (score >= 0.8) rating = 'EXCELLENT';
  else if (score >= 0.6) rating = 'ADEQUATE';
  else if (score >= 0.4) rating = 'DEGRADED';

  // Count fragmented short drops (0.10s < dur < 2.0s) per minute (RQ2 metric)
  const shortGaps = interruptions.filter(i => i.duration > 0.10 && i.duration < 2.0).length;
  const fragmentationRatePerMin = Number(((shortGaps / safeTotal) * 60).toFixed(1));
  let fragmentationRisk: SignalQualityIndex['fragmentationRisk'] = 'LOW';
  if (fragmentationRatePerMin >= 12) fragmentationRisk = 'HIGH';
  else if (fragmentationRatePerMin >= 5) fragmentationRisk = 'MODERATE';

  return {
    score,
    rLoss: Number(rLoss.toFixed(3)),
    cValid: Number(cValid.toFixed(3)),
    sStability: Number(sStability.toFixed(3)),
    rating,
    fragmentationRatePerMin,
    fragmentationRisk,
  };
}

/**
 * Extracts BALLADEER-aligned gaze-derived, ROI-grid, behavioral, and interruption features
 * per Table 4.6 & Table 4.7 of the ENPR 401 report.
 */
export function extractFeaturesFromGaze(
  gazePoints: GazePoint[],
  interruptions: InterruptionEvent[],
  sessionDurationSeconds: number,
  behavioralMetrics?: BehavioralTaskMetrics,
  taskProtocol: TaskProtocol = 'video-testbed'
): ExtractedFeatures {
  const safeDuration = Math.max(1, sessionDurationSeconds);

  if (gazePoints.length === 0) {
    return {
      et_dwell_mean_s: 0.35,
      et_dwell_sd_s: 0.25,
      et_dwell_cv: 0.71,
      et_dwell_max_s: 1.0,
      short_dwell_ratio: 0.3,
      et_row_sd: 2.1,
      spatial_entropy: 2.5,
      et_trans_dist_mean: 4.2,
      et_trans_dist_sd: 2.1,
      direction_entropy: 2.0,
      et_dwell_rate_change: -0.1,
      et_dwells_per_min_q1: 30,
      interruption_frequency_per_min: 0,
      mean_interruption_duration_s: 0,
      total_gap_time_s: 0,
      longest_gap_s: 0,
      ...(behavioralMetrics ? mapBehavioralToFeatures(behavioralMetrics) : {}),
    };
  }

  // 1. Dwells Segmentation
  // In Attention Robots mode, segment dwells by ROI cell/region; otherwise by screen spatial cluster
  const isRobotsGrid = taskProtocol === 'attention-robots';
  const dwells: Array<{
    duration: number;
    x: number;
    y: number;
    row: number;
    col: number;
    startTime: number;
  }> = [];
  let currentDwell: GazePoint[] = [];

  for (let i = 0; i < gazePoints.length; i++) {
    const pt = gazePoints[i];
    if (!pt.valid) {
      if (currentDwell.length > 0) {
        finalizeDwell(currentDwell, dwells, isRobotsGrid);
        currentDwell = [];
      }
      continue;
    }

    if (currentDwell.length === 0) {
      currentDwell.push(pt);
    } else {
      const prev = currentDwell[currentDwell.length - 1];
      const dt = (pt.t - prev.t) / 1000;
      const dx = pt.x - prev.x;
      const dy = pt.y - prev.y;
      const dist = Math.sqrt(dx * dx + dy * dy);

      const movedRegion =
        isRobotsGrid && pt.roiRow !== undefined && prev.roiRow !== undefined
          ? Math.abs(pt.roiRow - prev.roiRow) > 0 || Math.abs((pt.roiCol ?? 0) - (prev.roiCol ?? 0)) > 2
          : dist > 0.11;

      // Gap > 0.12s or moved to a new ROI cluster -> end dwell
      if (dt > 0.12 || movedRegion) {
        finalizeDwell(currentDwell, dwells, isRobotsGrid);
        currentDwell = [pt];
      } else {
        currentDwell.push(pt);
      }
    }
  }

  if (currentDwell.length > 0) {
    finalizeDwell(currentDwell, dwells, isRobotsGrid);
  }

  function finalizeDwell(
    points: GazePoint[],
    outputList: Array<{ duration: number; x: number; y: number; row: number; col: number; startTime: number }>,
    useGridRoi: boolean
  ) {
    if (points.length < 2) return;
    const start = points[0].t / 1000;
    const end = points[points.length - 1].t / 1000;
    const dur = Math.max(0.05, end - start);
    const avgX = points.reduce((acc, p) => acc + p.x, 0) / points.length;
    const avgY = points.reduce((acc, p) => acc + p.y, 0) / points.length;
    const avgRow = useGridRoi
      ? points.reduce((acc, p) => acc + (p.roiRow ?? Math.floor(p.y * 14)), 0) / points.length
      : avgY * 14;
    const avgCol = useGridRoi
      ? points.reduce((acc, p) => acc + (p.roiCol ?? Math.floor(p.x * 47)), 0) / points.length
      : avgX * 47;
    outputList.push({ duration: dur, x: avgX, y: avgY, row: avgRow, col: avgCol, startTime: start });
  }

  // Dwell statistics
  const dwellDurations = dwells.map(d => d.duration);
  const dwellCount = dwellDurations.length || 1;
  const dwellMean =
    dwellDurations.length > 0
      ? dwellDurations.reduce((a, b) => a + b, 0) / dwellDurations.length
      : 0.42;

  const dwellVariance =
    dwellDurations.length > 1
      ? dwellDurations.reduce((acc, val) => acc + Math.pow(val - dwellMean, 2), 0) /
        (dwellDurations.length - 1)
      : 0.04;
  const dwellSd = Math.sqrt(dwellVariance);
  const dwellCv = dwellMean > 0 ? dwellSd / dwellMean : 0.5;
  const dwellMax = dwellDurations.length > 0 ? Math.max(...dwellDurations) : dwellMean;
  const shortDwells = dwellDurations.filter(d => d < 0.2).length;
  const shortDwellRatio = shortDwells / dwellCount;

  // 2. Exploration: et_row_sd in BALLADEER 14-row grid units (0..13) + 4x4 Spatial Entropy
  const validPoints = gazePoints.filter(p => p.valid);
  const rowValues = validPoints.map(p =>
    p.roiRow !== undefined ? p.roiRow : Math.min(13, Math.max(0, p.y * 14))
  );
  const rowMean =
    rowValues.length > 0 ? rowValues.reduce((a, b) => a + b, 0) / rowValues.length : 6.5;
  const rowVariance =
    rowValues.length > 1
      ? rowValues.reduce((acc, r) => acc + Math.pow(r - rowMean, 2), 0) / rowValues.length
      : 1.5;
  const rowSd = Math.sqrt(rowVariance);

  // 4x4 spatial entropy grid
  const grid = new Array(16).fill(0);
  validPoints.forEach(p => {
    const col = Math.min(3, Math.max(0, Math.floor(p.x * 4)));
    const row = Math.min(3, Math.max(0, Math.floor(p.y * 4)));
    grid[row * 4 + col]++;
  });
  const totalGridPoints = validPoints.length || 1;
  let spatialEntropy = 0;
  for (const count of grid) {
    if (count > 0) {
      const p = count / totalGridPoints;
      spatialEntropy -= p * Math.log2(p);
    }
  }

  // 3. Transitions (in BALLADEER grid units when in Robots mode, scaled screen units otherwise)
  const transDists: number[] = [];
  const dirBins = new Array(8).fill(0);

  for (let i = 1; i < dwells.length; i++) {
    const prev = dwells[i - 1];
    const curr = dwells[i];
    const dx = isRobotsGrid ? curr.col - prev.col : (curr.x - prev.x) * 47;
    const dy = isRobotsGrid ? curr.row - prev.row : (curr.y - prev.y) * 14;
    const dist = Math.sqrt(dx * dx + dy * dy);
    transDists.push(dist);

    const angle = (Math.atan2(dy, dx) + 2 * Math.PI) % (2 * Math.PI);
    const bin = Math.min(7, Math.floor((angle / (2 * Math.PI)) * 8));
    dirBins[bin]++;
  }

  const transDistMean =
    transDists.length > 0
      ? transDists.reduce((a, b) => a + b, 0) / transDists.length
      : 4.5;
  const transDistVar =
    transDists.length > 1
      ? transDists.reduce((acc, d) => acc + Math.pow(d - transDistMean, 2), 0) / transDists.length
      : 4.0;
  const transDistSd = Math.sqrt(transDistVar);

  let directionEntropy = 0;
  const totalDirs = transDists.length || 1;
  for (const count of dirBins) {
    if (count > 0) {
      const p = count / totalDirs;
      directionEntropy -= p * Math.log2(p);
    }
  }

  // 4. Time course (Q1 vs Q4 dwell rates)
  const quarterDur = safeDuration / 4;
  const q1Dwells = dwells.filter(d => d.startTime < quarterDur).length;
  const q4Dwells = dwells.filter(d => d.startTime >= quarterDur * 3).length;

  const dwellsPerMinQ1 = quarterDur > 0 ? (q1Dwells / quarterDur) * 60 : 30;
  const dwellsPerMinQ4 = quarterDur > 0 ? (q4Dwells / quarterDur) * 60 : 25;
  const dwellRateChange = Number(
    ((dwellsPerMinQ4 - dwellsPerMinQ1) / Math.max(1, dwellsPerMinQ1)).toFixed(3)
  );

  // 5. Interruption features (RQ1)
  const interruptionCount = interruptions.length;
  const totalGapTime = interruptions.reduce((acc, i) => acc + i.duration, 0);
  const meanInterruptionDur = interruptionCount > 0 ? totalGapTime / interruptionCount : 0;
  const longestGap =
    interruptions.length > 0 ? Math.max(...interruptions.map(i => i.duration)) : 0;
  const interruptionFreqPerMin = Number(((interruptionCount / safeDuration) * 60).toFixed(2));

  // Optional Slackline ROI Focus Ratio computed directly from gazePoints if flagged
  const roiFlaggedPoints = validPoints.filter(p => p.onTargetRoi !== undefined);
  const computedFocusRatio =
    roiFlaggedPoints.length > 0
      ? Number(
          (
            roiFlaggedPoints.filter(p => p.onTargetRoi).length / roiFlaggedPoints.length
          ).toFixed(3)
        )
      : behavioralMetrics?.focusRatio;

  return {
    et_dwell_mean_s: Number(dwellMean.toFixed(3)),
    et_dwell_sd_s: Number(dwellSd.toFixed(3)),
    et_dwell_cv: Number(dwellCv.toFixed(3)),
    et_dwell_max_s: Number(dwellMax.toFixed(3)),
    short_dwell_ratio: Number(shortDwellRatio.toFixed(3)),
    et_row_sd: Number(rowSd.toFixed(2)),
    spatial_entropy: Number(spatialEntropy.toFixed(2)),
    et_trans_dist_mean: Number(transDistMean.toFixed(2)),
    et_trans_dist_sd: Number(transDistSd.toFixed(2)),
    direction_entropy: Number(directionEntropy.toFixed(2)),
    et_dwell_rate_change: dwellRateChange,
    et_dwells_per_min_q1: Number(dwellsPerMinQ1.toFixed(1)),
    interruption_frequency_per_min: interruptionFreqPerMin,
    mean_interruption_duration_s: Number(meanInterruptionDur.toFixed(2)),
    total_gap_time_s: Number(totalGapTime.toFixed(1)),
    longest_gap_s: Number(longestGap.toFixed(2)),
    ...(behavioralMetrics ? mapBehavioralToFeatures(behavioralMetrics) : {}),
    ...(computedFocusRatio !== undefined ? { et_sl_focus_ratio: computedFocusRatio } : {}),
  };
}

function mapBehavioralToFeatures(b: BehavioralTaskMetrics): Partial<ExtractedFeatures> {
  return {
    ...(b.accuracyPct !== undefined ? { beh_accuracy_pct: Number(b.accuracyPct.toFixed(1)) } : {}),
    ...(b.commissions !== undefined ? { beh_commissions: b.commissions } : {}),
    ...(b.omissions !== undefined ? { beh_omissions: b.omissions } : {}),
    ...(b.speedSdSeconds !== undefined ? { beh_speed_sd_s: Number(b.speedSdSeconds.toFixed(3)) } : {}),
    ...(b.rtMeanMs !== undefined ? { beh_rt_mean_ms: Math.round(b.rtMeanMs) } : {}),
    ...(b.rtSdMs !== undefined ? { beh_rt_sd_ms: Math.round(b.rtSdMs) } : {}),
    ...(b.focusRatio !== undefined ? { et_sl_focus_ratio: Number(b.focusRatio.toFixed(3)) } : {}),
  };
}

export interface StageCaptureData {
  gazePoints: GazePoint[];
  interruptions: InterruptionEvent[];
  durationSeconds: number;
  validGazeSeconds: number;
  sqi: SignalQualityIndex;
  behavioralMetrics: BehavioralTaskMetrics;
  nominalDurationSeconds?: number;
  abbreviatedDemo?: boolean;
}

/**
 * Merges Stage 1 (Attention Robots) and Stage 2 (Attention Slackline) into a single
 * BALLADEER participant capture payload while preserving raw 4-block Robots records,
 * maxBots, and 3-level (1, 6, 11) Slackline events for authoritative Python extraction.
 */
export function mergeBalladeerBatterySession(
  robots: StageCaptureData,
  slackline: StageCaptureData
): {
  gazePoints: GazePoint[];
  robotsGazePoints: GazePoint[];
  interruptions: InterruptionEvent[];
  durationSeconds: number;
  validGazeSeconds: number;
  sqi: SignalQualityIndex;
  extractedFeatures: ExtractedFeatures;
  behavioralMetrics: BehavioralTaskMetrics;
  abbreviatedDemo: boolean;
} {
  const robotsOffsetMs = robots.durationSeconds * 1000;
  const shiftedSlacklineGaze = slackline.gazePoints.map(pt => ({
    ...pt,
    t: pt.t + robotsOffsetMs,
    videoTime: pt.videoTime + robots.durationSeconds,
  }));
  const shiftedSlacklineGaps = slackline.interruptions.map(gap => ({
    ...gap,
    start: Number((gap.start + robots.durationSeconds).toFixed(2)),
    end: Number((gap.end + robots.durationSeconds).toFixed(2)),
  }));

  const combinedGaze = [...robots.gazePoints, ...shiftedSlacklineGaze];
  const combinedInterruptions = [...robots.interruptions, ...shiftedSlacklineGaps];
  const totalDuration = Math.max(1, robots.durationSeconds + slackline.durationSeconds);
  const totalValid = robots.validGazeSeconds + slackline.validGazeSeconds;
  const longestGap =
    combinedInterruptions.length > 0
      ? Math.max(...combinedInterruptions.map(i => i.duration))
      : 0;

  const combinedSqi = calculateSQI(totalDuration, totalValid, longestGap, combinedInterruptions);

  // Extract Robots grid-gaze + beh_rb_* summary from Stage 1 (UI preview; Python is authoritative)
  const robotsFeatures = extractFeaturesFromGaze(
    robots.gazePoints,
    robots.interruptions,
    robots.durationSeconds,
    robots.behavioralMetrics,
    'attention-robots'
  );

  // Extract Slackline et_sl_focus_ratio + beh_sl_* summary from Stage 2
  const slacklineFeatures = extractFeaturesFromGaze(
    slackline.gazePoints,
    slackline.interruptions,
    slackline.durationSeconds,
    slackline.behavioralMetrics,
    'attention-slackline'
  );

  const rbAcc = robots.behavioralMetrics.accuracyPct ?? 0;
  const slAcc = slackline.behavioralMetrics.accuracyPct ?? 0;
  const combinedAccuracy = Number(((rbAcc + slAcc) / 2).toFixed(1));
  const combinedCommissions =
    (robots.behavioralMetrics.commissions ?? 0) + (slackline.behavioralMetrics.commissions ?? 0);
  const combinedOmissions =
    (robots.behavioralMetrics.omissions ?? 0) + (slackline.behavioralMetrics.omissions ?? 0);
  const combinedHits =
    (robots.behavioralMetrics.hits ?? 0) + (slackline.behavioralMetrics.hits ?? 0);

  const extractedFeatures: ExtractedFeatures = {
    ...robotsFeatures,
    interruption_frequency_per_min: Number(
      ((combinedInterruptions.length / totalDuration) * 60).toFixed(2)
    ),
    total_gap_time_s: Number(
      combinedInterruptions.reduce((acc, g) => acc + g.duration, 0).toFixed(1)
    ),
    longest_gap_s: Number(longestGap.toFixed(2)),
    beh_accuracy_pct: combinedAccuracy,
    beh_commissions: combinedCommissions,
    beh_omissions: combinedOmissions,
    beh_speed_sd_s: robotsFeatures.beh_speed_sd_s,
    beh_rt_mean_ms: slacklineFeatures.beh_rt_mean_ms,
    beh_rt_sd_ms: slacklineFeatures.beh_rt_sd_ms,
    et_sl_focus_ratio: slacklineFeatures.et_sl_focus_ratio,
  };

  const abbreviatedDemo = Boolean(
    robots.abbreviatedDemo ||
      slackline.abbreviatedDemo ||
      robots.behavioralMetrics.abbreviatedDemo ||
      slackline.behavioralMetrics.abbreviatedDemo
  );

  const behavioralMetrics: BehavioralTaskMetrics = {
    taskType: 'balladeer-battery',
    hits: combinedHits,
    commissions: combinedCommissions,
    omissions: combinedOmissions,
    accuracyPct: combinedAccuracy,
    rowsCompleted: robots.behavioralMetrics.rowsCompleted,
    totalRows: robots.behavioralMetrics.totalRows,
    speedSdSeconds: robots.behavioralMetrics.speedSdSeconds,
    robotsBlocks: robots.behavioralMetrics.robotsBlocks,
    robotsMaxBots: robots.behavioralMetrics.robotsMaxBots,
    trialsCompleted: slackline.behavioralMetrics.trialsCompleted,
    totalTrials: slackline.behavioralMetrics.totalTrials,
    rtMeanMs: slackline.behavioralMetrics.rtMeanMs,
    rtSdMs: slackline.behavioralMetrics.rtSdMs,
    focusRatio: slackline.behavioralMetrics.focusRatio,
    slacklineLevelsPresent: slackline.behavioralMetrics.slacklineLevelsPresent,
    slacklineEvents: slackline.behavioralMetrics.slacklineEvents,
    abbreviatedDemo,
    robotsSummary: {
      hits: robots.behavioralMetrics.hits ?? 0,
      commissions: robots.behavioralMetrics.commissions ?? 0,
      omissions: robots.behavioralMetrics.omissions ?? 0,
      accuracyPct: rbAcc,
      speedSdSeconds: robots.behavioralMetrics.speedSdSeconds ?? 0,
    },
    slacklineSummary: {
      hits: slackline.behavioralMetrics.hits ?? 0,
      commissions: slackline.behavioralMetrics.commissions ?? 0,
      omissions: slackline.behavioralMetrics.omissions ?? 0,
      accuracyPct: slAcc,
      rtMeanMs: slackline.behavioralMetrics.rtMeanMs ?? 0,
      rtSdMs: slackline.behavioralMetrics.rtSdMs ?? 0,
      focusRatio: slackline.behavioralMetrics.focusRatio ?? 0,
    },
  };

  return {
    gazePoints: combinedGaze,
    robotsGazePoints: robots.gazePoints,
    interruptions: combinedInterruptions,
    durationSeconds: totalDuration,
    validGazeSeconds: totalValid,
    sqi: combinedSqi,
    extractedFeatures,
    behavioralMetrics,
    abbreviatedDemo,
  };
}
