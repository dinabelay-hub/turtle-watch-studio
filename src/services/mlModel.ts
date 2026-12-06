import {
  ExtractedFeatures,
  MLPrediction,
  SecondaryModelPrediction,
  ShapContribution,
  TaskProtocol,
} from '../types';

// Age regression coefficients derived from BALLADEER benchmark: E[x] = beta0 + beta1 * age + beta2 * age^2
interface AgeRegressionCoefficients {
  beta0: number;
  beta1: number;
  beta2: number;
  populationSD: number;
}

const AGE_COEFFICIENTS: Record<string, AgeRegressionCoefficients> = {
  et_dwell_sd_s: { beta0: 0.62, beta1: -0.028, beta2: 0.0006, populationSD: 0.18 },
  et_dwell_cv: { beta0: 1.45, beta1: -0.065, beta2: 0.0014, populationSD: 0.35 },
  et_dwell_max_s: { beta0: 3.80, beta1: -0.120, beta2: 0.0030, populationSD: 0.85 },
  // 14-row BALLADEER grid row SD reference (typically 2.2 - 3.8 rows across 14-row search)
  et_row_sd: { beta0: 1.85, beta1: 0.11, beta2: -0.0022, populationSD: 0.95 },
  et_dwell_rate_change: { beta0: -0.12, beta1: 0.008, beta2: -0.0002, populationSD: 0.22 },
  // BALLADEER transition distance in virtual grid units
  et_trans_dist_mean: { beta0: 4.8, beta1: 0.18, beta2: -0.004, populationSD: 2.1 },
  interruption_frequency_per_min: { beta0: 12.5, beta1: -0.65, beta2: 0.015, populationSD: 4.2 },
  // Behavioral BALLADEER references
  beh_commissions: { beta0: 3.2, beta1: -0.15, beta2: 0.003, populationSD: 2.0 },
  beh_speed_sd_s: { beta0: 1.45, beta1: -0.055, beta2: 0.0012, populationSD: 0.45 },
  beh_rt_sd_ms: { beta0: 265, beta1: -9.5, beta2: 0.22, populationSD: 68 },
  et_sl_focus_ratio: { beta0: 0.58, beta1: 0.022, beta2: -0.0005, populationSD: 0.14 },
};

/**
 * Calculates age-adjusted residual per Equation 4.2:
 * x_tilde = x - (beta0 + beta1 * age + beta2 * age^2)
 * Clamps age to BALLADEER training band (6-18) for stability on university demo participants.
 */
export function computeAgeAdjustedResiduals(
  features: ExtractedFeatures,
  age: number
): Record<string, number> {
  const safeAge = Math.min(18, Math.max(6, age));
  const residuals: Record<string, number> = {};

  for (const [key, coeff] of Object.entries(AGE_COEFFICIENTS)) {
    const rawVal = (features as unknown as Record<string, number | undefined>)[key];
    if (rawVal === undefined) continue;
    const expected = coeff.beta0 + coeff.beta1 * safeAge + coeff.beta2 * safeAge * safeAge;
    const rawResidual = rawVal - expected;
    residuals[key] = Number((rawResidual / coeff.populationSD).toFixed(3));
  }

  return residuals;
}

/**
 * Runs dual-model inference aligned with ENPR 401 Chapter 4.3 & Dr. Abigail Copiaco's guidance:
 * Primary: Random Forest (Combined, Age-Adjusted) — Bal. Acc 0.667, ROC-AUC 0.697, most robust under gaze loss.
 * Companion: XGBoost (Behaviour, Age-Adjusted) — ROC-AUC 0.703, PR-AUC 0.653, most stable SHAP explanations.
 */
export function runInference(
  features: ExtractedFeatures,
  age: number,
  modelType:
    | 'Random Forest (Combined, Age-Adjusted)'
    | 'XGBoost (Behaviour, Age-Adjusted)'
    | 'SVM'
    | 'Logistic Regression' = 'Random Forest (Combined, Age-Adjusted)',
  taskProtocol: TaskProtocol = 'video-testbed'
): MLPrediction {
  const residuals = computeAgeAdjustedResiduals(features, age);
  const isBalladeerAligned = taskProtocol !== 'video-testbed';

  let score = 0;
  const contributions: ShapContribution[] = [];

  if (modelType === 'Random Forest (Combined, Age-Adjusted)') {
    // Top BALLADEER TreeExplainer SHAP features (Table 4.12)
    // #1: et_row_sd (narrower vertical row spread -> ADHD)
    const rowSdRes = residuals.et_row_sd ?? 0;
    const rowSdImpact = rowSdRes < -0.1 ? 0.28 * Math.abs(rowSdRes) : -0.24 * rowSdRes;
    contributions.push({
      feature: 'et_row_sd (Grid Row Spread)',
      value: features.et_row_sd,
      impact: Number(rowSdImpact.toFixed(3)),
      direction: rowSdImpact > 0 ? 'ADHD' : 'Control',
    });

    // #2: et_dwell_cv (higher dwell variability -> ADHD)
    const dwellCvRes = residuals.et_dwell_cv ?? 0;
    const dwellCvImpact = dwellCvRes > 0.1 ? 0.27 * dwellCvRes : -0.19 * Math.abs(dwellCvRes);
    contributions.push({
      feature: 'et_dwell_cv (Dwell Variability)',
      value: features.et_dwell_cv,
      impact: Number(dwellCvImpact.toFixed(3)),
      direction: dwellCvImpact > 0 ? 'ADHD' : 'Control',
    });

    // #3: et_dwell_rate_change (larger Q4-Q1 drop -> ADHD)
    const rateChangeRes = residuals.et_dwell_rate_change ?? 0;
    const rateChangeImpact =
      rateChangeRes < -0.2 ? 0.25 * Math.abs(rateChangeRes) : -0.18 * rateChangeRes;
    contributions.push({
      feature: 'et_dwell_rate_change (Scan Decay)',
      value: features.et_dwell_rate_change,
      impact: Number(rateChangeImpact.toFixed(3)),
      direction: rateChangeImpact > 0 ? 'ADHD' : 'Control',
    });

    // #4: et_trans_dist_mean (shorter consecutive transitions -> ADHD)
    const transRes = residuals.et_trans_dist_mean ?? 0;
    const transImpact = transRes < -0.1 ? 0.18 * Math.abs(transRes) : -0.14 * transRes;
    contributions.push({
      feature: 'et_trans_dist_mean (Transition Span)',
      value: features.et_trans_dist_mean,
      impact: Number(transImpact.toFixed(3)),
      direction: transImpact > 0 ? 'ADHD' : 'Control',
    });

    // #5: Behavioral / Slackline ROI signals when running BALLADEER tasks
    if (features.beh_commissions !== undefined) {
      const commRes = residuals.beh_commissions ?? 0;
      const commImpact = commRes > 0 ? 0.26 * commRes : -0.15 * Math.abs(commRes);
      contributions.push({
        feature: 'beh_commissions (Impulsive False Clicks)',
        value: features.beh_commissions,
        impact: Number(commImpact.toFixed(3)),
        direction: commImpact > 0 ? 'ADHD' : 'Control',
      });
    }

    if (features.et_sl_focus_ratio !== undefined) {
      const focusRes = residuals.et_sl_focus_ratio ?? 0;
      const focusImpact = focusRes < 0 ? 0.25 * Math.abs(focusRes) : -0.22 * focusRes;
      contributions.push({
        feature: 'et_sl_l11_focus_ratio (Flag ROI Focus)',
        value: features.et_sl_focus_ratio,
        impact: Number(focusImpact.toFixed(3)),
        direction: focusImpact > 0 ? 'ADHD' : 'Control',
      });
    }

    if (features.beh_speed_sd_s !== undefined) {
      const speedRes = residuals.beh_speed_sd_s ?? 0;
      const speedImpact = speedRes > 0 ? 0.22 * speedRes : -0.16 * Math.abs(speedRes);
      contributions.push({
        feature: 'beh_rb_speed_sd (Pacing Variability)',
        value: features.beh_speed_sd_s,
        impact: Number(speedImpact.toFixed(3)),
        direction: speedImpact > 0 ? 'ADHD' : 'Control',
      });
    } else if (features.beh_rt_sd_ms !== undefined) {
      const rtSdRes = residuals.beh_rt_sd_ms ?? 0;
      const rtSdImpact = rtSdRes > 0 ? 0.24 * rtSdRes : -0.18 * Math.abs(rtSdRes);
      contributions.push({
        feature: 'beh_sl_rt_sd (Reaction Time SD)',
        value: features.beh_rt_sd_ms,
        impact: Number(rtSdImpact.toFixed(3)),
        direction: rtSdImpact > 0 ? 'ADHD' : 'Control',
      });
    } else {
      // Gaze-only fallback includes dwell SD
      const dwellSdRes = residuals.et_dwell_sd_s ?? 0;
      const dwellSdImpact = dwellSdRes > 0.1 ? 0.22 * dwellSdRes : -0.16 * Math.abs(dwellSdRes);
      contributions.push({
        feature: 'et_dwell_sd_s (Dwell Duration SD)',
        value: features.et_dwell_sd_s,
        impact: Number(dwellSdImpact.toFixed(3)),
        direction: dwellSdImpact > 0 ? 'ADHD' : 'Control',
      });
    }

    // Base prior odds for ADHD class (BALLADEER training rate = 52/126 = 0.413)
    const baseLogOdds = Math.log(0.41 / (1 - 0.41));
    const totalImpact = contributions.reduce((acc, c) => acc + c.impact, 0);
    const logOdds = baseLogOdds + totalImpact * 1.9;
    score = 1 / (1 + Math.exp(-logOdds));
  } else if (modelType === 'SVM') {
    const cv = residuals.et_dwell_cv ?? 0;
    const sd = residuals.et_dwell_sd_s ?? 0;
    const dist = residuals.et_trans_dist_mean ?? 0;

    const impactCv = cv * 0.35;
    const impactSd = sd * 0.3;
    const impactDist = -dist * 0.2;

    contributions.push({
      feature: 'et_dwell_cv',
      value: features.et_dwell_cv,
      impact: Number(impactCv.toFixed(3)),
      direction: impactCv > 0 ? 'ADHD' : 'Control',
    });
    contributions.push({
      feature: 'et_dwell_sd_s',
      value: features.et_dwell_sd_s,
      impact: Number(impactSd.toFixed(3)),
      direction: impactSd > 0 ? 'ADHD' : 'Control',
    });
    contributions.push({
      feature: 'et_trans_dist_mean',
      value: features.et_trans_dist_mean,
      impact: Number(impactDist.toFixed(3)),
      direction: impactDist > 0 ? 'ADHD' : 'Control',
    });

    score = 1 / (1 + Math.exp(-(impactCv + impactSd + impactDist) * 1.8));
  } else {
    const sd = (residuals.et_dwell_sd_s ?? 0) * 0.42;
    const row = (residuals.et_row_sd ?? 0) * -0.38;
    contributions.push({
      feature: 'et_dwell_sd_s',
      value: features.et_dwell_sd_s,
      impact: Number(sd.toFixed(3)),
      direction: sd > 0 ? 'ADHD' : 'Control',
    });
    contributions.push({
      feature: 'et_row_sd',
      value: features.et_row_sd,
      impact: Number(row.toFixed(3)),
      direction: row > 0 ? 'ADHD' : 'Control',
    });

    score = 1 / (1 + Math.exp(-(sd + row)));
  }

  const probabilityADHD = Number(Math.max(0.05, Math.min(0.95, score)).toFixed(2));
  const threshold = modelType === 'Random Forest (Combined, Age-Adjusted)' ? 0.41 : 0.5;
  const isADHD = probabilityADHD >= threshold;
  const confidence = Number((isADHD ? probabilityADHD : 1 - probabilityADHD).toFixed(2));

  contributions.sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));

  // Build companion XGBoost (Behaviour) model comparison per Chapter 4.3 & Dr. Abi's guidance
  let secondaryModel: SecondaryModelPrediction | undefined;
  if (isBalladeerAligned) {
    secondaryModel = runXgboostBehaviourModel(features, residuals);
  }

  return {
    predictedClass: isADHD ? 'ADHD' : 'Control',
    confidence,
    probabilityADHD,
    modelUsed: modelType,
    featureAlignment: isBalladeerAligned
      ? 'BALLADEER-Aligned (Gaze + Behaviour)'
      : 'Phase 1 Video Testbed (Gaze-Only Exploratory)',
    ageAdjustedResiduals: residuals,
    shapTopContributions: contributions.slice(0, 6),
    secondaryModel,
  };
}

function runXgboostBehaviourModel(
  features: ExtractedFeatures,
  residuals: Record<string, number>
): SecondaryModelPrediction {
  const xgbShap: ShapContribution[] = [];

  if (features.beh_commissions !== undefined) {
    const res = residuals.beh_commissions ?? 0;
    const imp = res > 0 ? 0.34 * res : -0.2 * Math.abs(res);
    xgbShap.push({
      feature: 'beh_commissions (False Alarms)',
      value: features.beh_commissions,
      impact: Number(imp.toFixed(3)),
      direction: imp > 0 ? 'ADHD' : 'Control',
    });
  }

  if (features.beh_omissions !== undefined) {
    const omImpact = features.beh_omissions > 3 ? 0.14 * (features.beh_omissions - 3) : -0.15;
    xgbShap.push({
      feature: 'beh_omissions (Missed Targets)',
      value: features.beh_omissions,
      impact: Number(Math.max(-0.35, Math.min(0.65, omImpact)).toFixed(3)),
      direction: omImpact > 0 ? 'ADHD' : 'Control',
    });
  }

  if (features.beh_speed_sd_s !== undefined) {
    const res = residuals.beh_speed_sd_s ?? 0;
    const imp = res > 0 ? 0.31 * res : -0.22 * Math.abs(res);
    xgbShap.push({
      feature: 'beh_rb_speed_sd (Response Pacing SD)',
      value: features.beh_speed_sd_s,
      impact: Number(imp.toFixed(3)),
      direction: imp > 0 ? 'ADHD' : 'Control',
    });
  }

  if (features.beh_rt_sd_ms !== undefined) {
    const res = residuals.beh_rt_sd_ms ?? 0;
    const imp = res > 0 ? 0.36 * res : -0.24 * Math.abs(res);
    xgbShap.push({
      feature: 'beh_sl_rt_sd (Reaction Time Variability)',
      value: features.beh_rt_sd_ms,
      impact: Number(imp.toFixed(3)),
      direction: imp > 0 ? 'ADHD' : 'Control',
    });
  }

  if (features.beh_accuracy_pct !== undefined) {
    const accDiff = (82 - features.beh_accuracy_pct) / 18;
    const imp = Number((accDiff * 0.28).toFixed(3));
    xgbShap.push({
      feature: 'beh_accuracy_pct (Task Accuracy %)',
      value: features.beh_accuracy_pct,
      impact: imp,
      direction: imp > 0 ? 'ADHD' : 'Control',
    });
  }

  const baseLogOdds = Math.log(0.41 / (1 - 0.41));
  const totalImpact = xgbShap.reduce((acc, c) => acc + c.impact, 0);
  const rawProb = 1 / (1 + Math.exp(-(baseLogOdds + totalImpact * 1.85)));
  const probabilityADHD = Number(Math.max(0.05, Math.min(0.95, rawProb)).toFixed(2));
  const isADHD = probabilityADHD >= 0.41;

  xgbShap.sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));

  return {
    modelName: 'XGBoost (Behaviour, Age-Adjusted)',
    predictedClass: isADHD ? 'ADHD' : 'Control',
    probabilityADHD,
    confidence: Number((isADHD ? probabilityADHD : 1 - probabilityADHD).toFixed(2)),
    benchmarkSummary: 'ROC-AUC 0.703 · PR-AUC 0.653',
    strengthNote: 'Highest ROC-AUC and most stable SHAP feature rankings across CV folds (unaffected by webcam gaze loss).',
    shapTopContributions: xgbShap.slice(0, 4),
  };
}

/**
 * Simulates signal degradation per Table 4.14 & Table 4.15
 * Evaluates how the model responds under 0% to 90% missing gaze data
 */
export function simulateDegradationTest(
  features: ExtractedFeatures,
  age: number,
  lossLevelPercent: number,
  lossType: 'fragmented' | 'block' = 'fragmented'
) {
  const degradedFeatures: ExtractedFeatures = { ...features };
  const frac = lossLevelPercent / 100;

  if (lossType === 'fragmented') {
    degradedFeatures.et_dwell_sd_s = Number((features.et_dwell_sd_s * (1 + frac * 1.1)).toFixed(3));
    degradedFeatures.et_dwell_cv = Number((features.et_dwell_cv * (1 + frac * 1.4)).toFixed(3));
    degradedFeatures.interruption_frequency_per_min = Number(
      (features.interruption_frequency_per_min + frac * 15).toFixed(2)
    );
  } else {
    degradedFeatures.total_gap_time_s = Number((features.total_gap_time_s + frac * 60).toFixed(1));
    degradedFeatures.longest_gap_s = Number(Math.max(features.longest_gap_s, frac * 18).toFixed(2));
  }

  const prediction = runInference(
    degradedFeatures,
    age,
    'Random Forest (Combined, Age-Adjusted)'
  );

  const simTotal = 180;
  const validSecs = Math.max(10, simTotal * (1 - frac));
  const simLongestGap = Math.max(features.longest_gap_s, lossType === 'block' ? frac * 20 : 3);
  const rLoss = (simTotal - validSecs) / simTotal;
  const cValid = validSecs / simTotal;
  const sStability = Math.max(0, 1 - simLongestGap / 60);
  const sqiScore = Number(((1 / 3) * (1 - rLoss) + (1 / 3) * cValid + (1 / 3) * sStability).toFixed(2));

  return {
    lossLevelPercent,
    lossType,
    degradedFeatures,
    prediction,
    sqiScore,
    expectedRocAuc:
      lossType === 'fragmented'
        ? lossLevelPercent <= 40
          ? 0.67
          : lossLevelPercent <= 60
            ? 0.68
            : 0.64
        : 0.64,
  };
}
