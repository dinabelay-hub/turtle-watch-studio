import { GazePoint, InterruptionEvent, OcularEyeData } from '../types';

export interface CalibrationMapping {
  offsetX: number;
  offsetY: number;
  scaleX: number;
  scaleY: number;
}

export interface CalibrationQuality {
  isCalibrated: boolean;
  sampleCount: number;
  meanErrorPct: number | null;
}

export type EyeTrackingEngineType = 'mediapipe3d' | 'webgazer' | 'irisVision' | 'simulated';

/**
 * Solves a small linear system A * x = b using Gaussian elimination with partial pivoting.
 * Used for 6-parameter Ridge Regression gaze calibration in pure TypeScript.
 */
function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    // Partial pivoting
    let maxRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(M[row][col]);
      if (val > maxVal) {
        maxVal = val;
        maxRow = row;
      }
    }

    if (maxVal < 1e-10) {
      return null;
    }

    if (maxRow !== col) {
      const tmp = M[col];
      M[col] = M[maxRow];
      M[maxRow] = tmp;
    }

    // Eliminate below
    const pivot = M[col][col];
    for (let row = col + 1; row < n; row++) {
      const factor = M[row][col] / pivot;
      for (let k = col; k <= n; k++) {
        M[row][k] -= factor * M[col][k];
      }
    }
  }

  // Back substitution
  const x = new Array(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let sum = M[row][n];
    for (let col = row + 1; col < n; col++) {
      sum -= M[row][col] * x[col];
    }
    x[row] = sum / M[row][row];
  }

  return x;
}

/**
 * Fits regularized Ridge Regression weights: w = (X^T X + lambda * I)^-1 X^T y
 * Bias term (index 0) is not penalized.
 */
function fitRidgeRegression(
  X: number[][],
  y: number[],
  lambda: number = 0.0008
): number[] | null {
  if (X.length === 0) return null;
  const d = X[0].length;
  const XtX: number[][] = Array.from({ length: d }, () => new Array(d).fill(0));
  const Xty: number[] = new Array(d).fill(0);

  for (let i = 0; i < X.length; i++) {
    const row = X[i];
    const target = y[i];
    for (let j = 0; j < d; j++) {
      Xty[j] += row[j] * target;
      for (let k = 0; k < d; k++) {
        XtX[j][k] += row[j] * row[k];
      }
    }
  }

  for (let j = 1; j < d; j++) {
    XtX[j][j] += lambda;
  }

  return solveLinearSystem(XtX, Xty);
}

/**
 * FixationStabilizer implements an adaptive velocity-based fixation/saccade filter.
 * - Dampens micro-jitter when eyes are steady on a target.
 * - Snaps responsively during true saccades across full-screen distances.
 */
export class FixationStabilizer {
  private currentX: number = 0.5;
  private currentY: number = 0.5;

  // Micro-jitter deadband (~0.5% of screen)
  private readonly DEADBAND_THRESHOLD = 0.005;
  // Saccade jump threshold (~3.0% of screen)
  private readonly SACCADE_THRESHOLD = 0.03;

  public update(rawX: number, rawY: number): { x: number; y: number; isFixating: boolean } {
    const dx = rawX - this.currentX;
    const dy = rawY - this.currentY;
    const dist = Math.hypot(dx, dy);

    if (dist < this.DEADBAND_THRESHOLD) {
      // Micro-tremor suppression
      this.currentX += dx * 0.15;
      this.currentY += dy * 0.15;
      return { x: this.currentX, y: this.currentY, isFixating: true };
    } else if (dist < this.SACCADE_THRESHOLD) {
      // Smooth pursuit / slow drift
      this.currentX += dx * 0.38;
      this.currentY += dy * 0.38;
      return { x: this.currentX, y: this.currentY, isFixating: true };
    } else {
      // Saccadic jump to new target (responsive blend to avoid visual stutter)
      this.currentX += dx * 0.72;
      this.currentY += dy * 0.72;
      return { x: this.currentX, y: this.currentY, isFixating: false };
    }
  }

  public reset(x: number = 0.5, y: number = 0.5) {
    this.currentX = x;
    this.currentY = y;
  }
}

export class WebcamEyeTracker {
  private videoElement: HTMLVideoElement | null = null;
  private canvasElement: HTMLCanvasElement;
  private canvasCtx: CanvasRenderingContext2D | null;
  private mediaStream: MediaStream | null = null;
  private isRunning: boolean = false;
  private animationFrameId: number | null = null;

  // Selected engine: MediaPipe 3D Iris as primary research engine
  private engineType: EyeTrackingEngineType = 'mediapipe3d';
  private webgazerInitialized: boolean = false;
  private faceMeshInstance: any = null;
  private faceMeshLoading: boolean = false;
  private isProcessingFaceMesh: boolean = false;

  // Adaptive Fixation & Saccade Stabilizer
  private stabilizer: FixationStabilizer = new FixationStabilizer();

  // Tracking state
  private lastX: number = 0.5;
  private lastY: number = 0.5;
  private lastRawIrisX: number = 0.5;
  private lastRawIrisY: number = 0.5;
  private lastYawDeg: number = 0;
  private lastPitchDeg: number = 0;
  private consecutiveInvalidCount: number = 0;
  private inInterruption: boolean = false;
  private interruptionStartTime: number = 0;
  private interruptionReason: string = '';

  // Rolling buffer of recent 6D ocular + head-pose feature vectors for low-noise calibration clicks
  private recentFeatures: number[][] = [];

  // Trained 6-parameter Ridge Regression weights for MediaPipe 3D Iris
  private weightsX: number[] | null = null;
  private weightsY: number[] | null = null;
  private calibrationMeanErrorPct: number | null = null;
  private sensitivityFactor: number = 1.0;

  // Fallback linear calibration parameters (used by IrisVision or before calibration)
  private calibration: CalibrationMapping = {
    offsetX: 0,
    offsetY: 0,
    scaleX: 1.0,
    scaleY: 1.0,
  };

  private calibrationSamples: Array<{
    targetX: number;
    targetY: number;
    features: number[] | null;
    pupilX: number;
    pupilY: number;
  }> = [];

  // Callbacks
  private onGazeCallback: ((point: GazePoint) => void) | null = null;
  private onInterruptionCallback: ((interruption: InterruptionEvent) => void) | null = null;
  private onStatusCallback: ((status: { active: boolean; error?: string; hasStream: boolean; engine: string }) => void) | null = null;

  // Simulated fallback
  private simulatedGazeTarget: { x: number; y: number } = { x: 0.5, y: 0.5 };
  // Guard against high-frequency WebGazer / rAF callback floods
  private lastEmitTimeMs: number = 0;

  constructor() {
    this.canvasElement = document.createElement('canvas');
    this.canvasElement.width = 320;
    this.canvasElement.height = 240;
    this.canvasCtx = this.canvasElement.getContext('2d', { willReadFrequently: true });
  }

  public getMediaStream(): MediaStream | null {
    return this.mediaStream;
  }

  public setEngineType(engine: EyeTrackingEngineType) {
    this.engineType = engine;
    if (engine === 'webgazer' && !this.webgazerInitialized) {
      this.initWebGazer();
    } else if (engine === 'mediapipe3d') {
      this.initMediaPipeFaceMesh();
    }
  }

  public getEngineType(): EyeTrackingEngineType {
    return this.engineType;
  }

  public setSimulatedMode(enabled: boolean) {
    if (enabled) {
      this.engineType = 'simulated';
    } else if (this.engineType === 'simulated') {
      this.engineType = 'mediapipe3d';
    }
  }

  public isSimulated(): boolean {
    return this.engineType === 'simulated';
  }

  public setSimulatedTarget(x: number, y: number) {
    this.simulatedGazeTarget = {
      x: Math.max(0.01, Math.min(0.99, x)),
      y: Math.max(0.01, Math.min(0.99, y)),
    };
  }

  public onGaze(cb: (point: GazePoint) => void) {
    this.onGazeCallback = cb;
  }

  public onInterruption(cb: (interruption: InterruptionEvent) => void) {
    this.onInterruptionCallback = cb;
  }

  public onStatus(cb: (status: { active: boolean; error?: string; hasStream: boolean; engine: string }) => void) {
    this.onStatusCallback = cb;
  }

  public setCalibration(calibration: CalibrationMapping) {
    this.calibration = calibration;
  }

  public resetCalibration() {
    this.calibrationSamples = [];
    this.weightsX = null;
    this.weightsY = null;
    this.calibrationMeanErrorPct = null;
    this.calibration = {
      offsetX: 0,
      offsetY: 0,
      scaleX: 1.0,
      scaleY: 1.0,
    };
    this.stabilizer.reset(0.5, 0.5);

    const wg = (window as any).webgazer;
    if (wg && typeof wg.clearData === 'function' && this.webgazerInitialized) {
      try {
        wg.clearData();
      } catch {
        // Ignore if not active
      }
    }
  }

  public getCalibrationQuality(): CalibrationQuality {
    return {
      isCalibrated: Boolean(this.weightsX && this.weightsY) || this.calibrationSamples.length >= 6,
      sampleCount: this.calibrationSamples.length,
      meanErrorPct: this.calibrationMeanErrorPct,
    };
  }

  public setSensitivity(factor: number) {
    this.sensitivityFactor = Math.max(0.6, Math.min(2.5, factor));
  }

  public getSensitivity(): number {
    return this.sensitivityFactor;
  }

  /**
   * Called when participant clicks a full-screen calibration target at (screenPixelX, screenPixelY).
   * Records averaged recent ocular + head-pose features and updates Ridge Regression mapping.
   */
  public recordCalibrationPoint(screenPixelX: number, screenPixelY: number) {
    const wg = (window as any).webgazer;
    if (wg && typeof wg.recordScreenPosition === 'function' && this.engineType === 'webgazer') {
      try {
        wg.recordScreenPosition(screenPixelX, screenPixelY, 'click');
      } catch (err) {
        console.warn('WebGazer recordScreenPosition error:', err);
      }
    }

    const normTargetX = Math.max(0.01, Math.min(0.99, screenPixelX / (window.innerWidth || 1)));
    const normTargetY = Math.max(0.01, Math.min(0.99, screenPixelY / (window.innerHeight || 1)));

    // Average last up-to-5 ocular feature frames for noise immunity
    let avgFeatures: number[] | null = null;
    if (this.recentFeatures.length > 0) {
      const dim = this.recentFeatures[0].length;
      avgFeatures = new Array(dim).fill(0);
      for (const f of this.recentFeatures) {
        for (let j = 0; j < dim; j++) {
          avgFeatures[j] += f[j];
        }
      }
      for (let j = 0; j < dim; j++) {
        avgFeatures[j] /= this.recentFeatures.length;
      }
    }

    this.calibrationSamples.push({
      targetX: normTargetX,
      targetY: normTargetY,
      features: avgFeatures,
      pupilX: this.lastRawIrisX,
      pupilY: this.lastRawIrisY,
    });

    if (this.calibrationSamples.length >= 4) {
      this.recalculateCalibrationMapping();
    }
  }

  private recalculateCalibrationMapping() {
    const samples = this.calibrationSamples;
    if (samples.length < 4) return;

    if (this.engineType === 'mediapipe3d') {
      const validFeatureSamples = samples.filter(s => s.features !== null);
      if (validFeatureSamples.length < 4) return;

      const X = validFeatureSamples.map(s => s.features!);
      const yX = validFeatureSamples.map(s => s.targetX);
      const yY = validFeatureSamples.map(s => s.targetY);

      // Slightly higher regularization with fewer points, tighter fit with full 9-point (18-click) grid
      const lambda = validFeatureSamples.length >= 10 ? 0.0005 : 0.0025;
      const wX = fitRidgeRegression(X, yX, lambda);
      const wY = fitRidgeRegression(X, yY, lambda);

      if (wX && wY) {
        this.weightsX = wX;
        this.weightsY = wY;

        // Compute mean Euclidean calibration error as % of viewport diagonal
        let totalErr = 0;
        for (let i = 0; i < validFeatureSamples.length; i++) {
          const predX = this.dot(wX, X[i]);
          const predY = this.dot(wY, X[i]);
          totalErr += Math.hypot(predX - yX[i], predY - yY[i]);
        }
        this.calibrationMeanErrorPct = Number(((totalErr / validFeatureSamples.length) * 100).toFixed(1));
      }
    } else {
      // 2D Pupil Centroid Linear Regression for IrisVision fallback
      const meanTargetX = samples.reduce((acc, s) => acc + s.targetX, 0) / samples.length;
      const meanTargetY = samples.reduce((acc, s) => acc + s.targetY, 0) / samples.length;
      const meanPupilX = samples.reduce((acc, s) => acc + s.pupilX, 0) / samples.length;
      const meanPupilY = samples.reduce((acc, s) => acc + s.pupilY, 0) / samples.length;

      const varPupilX = samples.reduce((acc, s) => acc + Math.pow(s.pupilX - meanPupilX, 2), 0) || 0.01;
      const varPupilY = samples.reduce((acc, s) => acc + Math.pow(s.pupilY - meanPupilY, 2), 0) || 0.01;

      const covX = samples.reduce((acc, s) => acc + (s.pupilX - meanPupilX) * (s.targetX - meanTargetX), 0);
      const covY = samples.reduce((acc, s) => acc + (s.pupilY - meanPupilY) * (s.targetY - meanTargetY), 0);

      const scaleX = Math.max(-4.0, Math.min(4.0, covX / varPupilX));
      const scaleY = Math.max(-4.0, Math.min(4.0, covY / varPupilY));

      this.calibration = {
        offsetX: meanTargetX - meanPupilX * scaleX,
        offsetY: meanTargetY - meanPupilY * scaleY,
        scaleX,
        scaleY,
      };
    }
  }

  private dot(a: number[], b: number[]): number {
    let s = 0;
    for (let i = 0; i < a.length; i++) {
      s += a[i] * b[i];
    }
    return s;
  }

  /**
   * Initializes MediaPipe Face Mesh with refined 478 3D Iris landmarks
   */
  private async initMediaPipeFaceMesh(): Promise<boolean> {
    if (this.faceMeshInstance) return true;
    if (this.faceMeshLoading) return false;

    const FM = (window as any).FaceMesh;
    if (!FM) {
      console.log('MediaPipe FaceMesh script not yet loaded from CDN.');
      return false;
    }

    try {
      this.faceMeshLoading = true;
      const faceMesh = new FM({
        locateFile: (file: string) => `https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/${file}`,
      });

      faceMesh.setOptions({
        maxNumFaces: 1,
        refineLandmarks: true, // Enables sub-pixel 3D Iris landmarks 468 & 473
        minDetectionConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });

      faceMesh.onResults(this.handleFaceMeshResults.bind(this));
      this.faceMeshInstance = faceMesh;
      this.faceMeshLoading = false;
      return true;
    } catch (err) {
      console.warn('Failed to initialize MediaPipe FaceMesh:', err);
      this.faceMeshLoading = false;
      return false;
    }
  }

  /**
   * Extracts rigid-canthus iris displacement, eyelid openness, and 3D head pose
   * from MediaPipe 478-point FaceMesh landmarks and maps to full-screen [0, 1] x [0, 1].
   */
  private handleFaceMeshResults(results: any) {
    if (!this.isRunning || this.engineType !== 'mediapipe3d') return;
    const timestamp = performance.now();

    if (!results.multiFaceLandmarks || results.multiFaceLandmarks.length === 0) {
      this.emitGaze(this.lastX, this.lastY, false, 0.1, timestamp, 'MediaPipe3D');
      return;
    }

    const landmarks = results.multiFaceLandmarks[0];

    // Refined Iris centers: 468 (Left), 473 (Right)
    const leftIris = landmarks[468];
    const rightIris = landmarks[473];

    // Rigid eye canthi (corners) & eyelid margins
    const p33 = landmarks[33];   // Left outer canthus
    const p133 = landmarks[133]; // Left inner canthus
    const p159 = landmarks[159]; // Left upper lid
    const p145 = landmarks[145]; // Left lower lid

    const p263 = landmarks[263]; // Right outer canthus
    const p362 = landmarks[362]; // Right inner canthus
    const p386 = landmarks[386]; // Right upper lid
    const p374 = landmarks[374]; // Right lower lid

    // Rigid cranial face references for head-pose compensation
    const noseTip = landmarks[1];
    const leftTemple = landmarks[234];
    const rightTemple = landmarks[454];
    const forehead = landmarks[10];
    const chin = landmarks[152];

    if (!leftIris || !rightIris || !p33 || !p133 || !p263 || !p362 || !noseTip || !leftTemple || !rightTemple || !forehead || !chin) {
      this.emitGaze(this.lastX, this.lastY, false, 0.2, timestamp, 'MediaPipe3D');
      return;
    }

    // Eye widths & Eye Aspect Ratio (EAR) for blink detection
    const leftWidth = Math.hypot(p33.x - p133.x, p33.y - p133.y) || 0.02;
    const rightWidth = Math.hypot(p263.x - p362.x, p263.y - p362.y) || 0.02;

    const leftHeight = Math.hypot(p159.x - p145.x, p159.y - p145.y);
    const rightHeight = Math.hypot(p386.x - p374.x, p386.y - p374.y);

    const leftEAR = leftHeight / leftWidth;
    const rightEAR = rightHeight / rightWidth;
    const avgEAR = (leftEAR + rightEAR) / 2;

    const leftBlink = leftEAR < 0.14;
    const rightBlink = rightEAR < 0.14;

    if (leftBlink && rightBlink) {
      this.emitGaze(
        this.lastX,
        this.lastY,
        false,
        0.15,
        timestamp,
        'MediaPipe3D',
        { detected: false, pupilX: 0.5, pupilY: 0.5, blink: true },
        { detected: false, pupilX: 0.5, pupilY: 0.5, blink: true }
      );
      return;
    }

    // 1. Rigid-corner normalized iris displacement (immune to drooping upper eyelid when looking down)
    const leftMidX = (p33.x + p133.x) / 2;
    const leftMidY = (p33.y + p133.y) / 2;
    const rightMidX = (p263.x + p362.x) / 2;
    const rightMidY = (p263.y + p362.y) / 2;

    const leftRelX = (leftIris.x - leftMidX) / leftWidth;
    const leftRelY = (leftIris.y - leftMidY) / leftWidth;
    const rightRelX = (rightIris.x - rightMidX) / rightWidth;
    const rightRelY = (rightIris.y - rightMidY) / rightWidth;

    const irisX = (leftRelX + rightRelX) / 2;
    const irisY = (leftRelY + rightRelY) / 2;

    // 2. Head yaw & pitch normalized by face dimensions
    const faceWidth = Math.hypot(rightTemple.x - leftTemple.x, rightTemple.y - leftTemple.y) || 0.2;
    const faceHeight = Math.hypot(chin.x - forehead.x, chin.y - forehead.y) || 0.25;
    const headYaw = (noseTip.x - (leftTemple.x + rightTemple.x) / 2) / faceWidth;
    const headPitch = (noseTip.y - (forehead.y + chin.y) / 2) / faceHeight;

    // 3. Build 6D feature vector and push to rolling calibration buffer
    const features = [1.0, irisX, irisY, avgEAR, headYaw, headPitch];
    this.recentFeatures.push(features);
    if (this.recentFeatures.length > 5) {
      this.recentFeatures.shift();
    }

    // Angular telemetry display (degrees)
    this.lastYawDeg = Number((-(irisX * 65 + headYaw * 35)).toFixed(1));
    this.lastPitchDeg = Number(((irisY * 75 + (headPitch - 0.06) * 40)).toFixed(1));

    // 4. Map to Full-Screen Normalized Coordinates [0, 1] x [0, 1]
    let normX: number;
    let normY: number;

    if (this.weightsX && this.weightsY) {
      // Personalized 9-point Ridge Regression full-screen prediction
      const predX = this.dot(this.weightsX, features);
      const predY = this.dot(this.weightsY, features);
      normX = 0.5 + (predX - 0.5) * this.sensitivityFactor;
      normY = 0.5 + (predY - 0.5) * this.sensitivityFactor;
    } else {
      // Responsive pre-calibration full-screen baseline (front camera horizontally mirrored)
      const baseX = 0.5 - (irisX * 3.8 + headYaw * 1.45) * this.sensitivityFactor;
      const baseY = 0.5 + (irisY * 5.2 + (headPitch - 0.06) * 1.75) * this.sensitivityFactor;
      normX = baseX;
      normY = baseY;
    }

    normX = Math.max(0.01, Math.min(0.99, normX));
    normY = Math.max(0.01, Math.min(0.99, normY));

    // Visual socket-relative coordinates for camera preview HUD
    const leftPupilVisX = Math.max(0, Math.min(1, 0.5 + leftRelX * 2.2));
    const leftPupilVisY = Math.max(0, Math.min(1, 0.5 + leftRelY * 2.8));
    const rightPupilVisX = Math.max(0, Math.min(1, 0.5 + rightRelX * 2.2));
    const rightPupilVisY = Math.max(0, Math.min(1, 0.5 + rightRelY * 2.8));

    this.lastRawIrisX = (leftPupilVisX + rightPupilVisX) / 2;
    this.lastRawIrisY = (leftPupilVisY + rightPupilVisY) / 2;

    const leftEyeData: OcularEyeData = {
      detected: !leftBlink,
      pupilX: leftPupilVisX,
      pupilY: leftPupilVisY,
      blink: leftBlink,
    };

    const rightEyeData: OcularEyeData = {
      detected: !rightBlink,
      pupilX: rightPupilVisX,
      pupilY: rightPupilVisY,
      blink: rightBlink,
    };

    this.emitGaze(normX, normY, true, 0.96, timestamp, 'MediaPipe3D', leftEyeData, rightEyeData);
  }

  /**
   * Initializes WebGazer.js if available in window
   */
  private async initWebGazer(): Promise<boolean> {
    const wg = (window as any).webgazer;
    if (!wg) {
      console.log('WebGazer script not yet loaded on window, using MediaPipe 3D Iris.');
      return false;
    }

    try {
      if (!this.webgazerInitialized) {
        wg.params.showVideoPreview = false;
        wg.params.showFaceOverlay = false;
        wg.params.showFaceFeedbackBox = false;

        if (typeof wg.applyKalmanFilter === 'function') {
          wg.applyKalmanFilter(true);
        }

        await wg
          .setRegression('ridge')
          .setGazeListener((data: any, elapsedTime: number) => {
            if (this.engineType !== 'webgazer') return;

            if (data && data.x !== null && data.y !== null && !isNaN(data.x) && !isNaN(data.y)) {
              const screenW = window.innerWidth || 1920;
              const screenH = window.innerHeight || 1080;
              const normX = Math.max(0.01, Math.min(0.99, data.x / screenW));
              const normY = Math.max(0.01, Math.min(0.99, data.y / screenH));

              this.emitGaze(normX, normY, true, 0.92, elapsedTime, 'WebGazer');
            } else {
              this.emitGaze(this.lastX, this.lastY, false, 0.1, elapsedTime, 'WebGazer');
            }
          })
          .begin();

        if (typeof wg.removeMouseEventListeners === 'function') {
          wg.removeMouseEventListeners();
        }

        wg.showVideoPreview(false).showPredictionPoints(false);
        this.webgazerInitialized = true;
      }
      return true;
    } catch (err) {
      console.warn('WebGazer begin failed:', err);
      this.webgazerInitialized = false;
      return false;
    }
  }

  public async startWebcam(videoElem: HTMLVideoElement): Promise<boolean> {
    this.videoElement = videoElem;

    // If stream is already running on this video element, keep it alive seamlessly
    if (this.mediaStream && this.isRunning && this.videoElement.srcObject === this.mediaStream) {
      return true;
    }

    if (this.engineType === 'webgazer') {
      const initialized = await this.initWebGazer();
      if (initialized) {
        this.isRunning = true;
        this.onStatusCallback?.({
          active: true,
          hasStream: true,
          engine: 'WebGazer (Ridge Regression)',
        });
        return true;
      }
    }

    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          facingMode: 'user',
        },
      });

      this.videoElement.srcObject = this.mediaStream;
      await this.videoElement.play();
      this.isRunning = true;

      if (this.engineType === 'mediapipe3d') {
        const mpReady = await this.initMediaPipeFaceMesh();
        if (!mpReady) {
          setTimeout(() => this.initMediaPipeFaceMesh(), 1200);
        }
      }

      this.startProcessingLoop();

      this.onStatusCallback?.({
        active: true,
        hasStream: true,
        engine:
          this.engineType === 'mediapipe3d'
            ? 'MediaPipe 3D Iris (Full-Screen Ridge)'
            : 'Dual-Iris Ocular Vision (Landmark Isolation)',
      });
      return true;
    } catch (err: any) {
      console.warn('Webcam permission denied, falling back to Interactive Cursor Gaze mode:', err);
      this.engineType = 'simulated';
      this.isRunning = true;
      this.startProcessingLoop();
      this.onStatusCallback?.({
        active: true,
        hasStream: false,
        engine: 'Interactive Cursor Gaze (Simulated)',
        error: 'Webcam unavailable. Interactive Cursor Gaze active.',
      });
      return false;
    }
  }

  public startSimulated() {
    this.engineType = 'simulated';
    if (!this.isRunning) {
      this.isRunning = true;
      this.startProcessingLoop();
    }
    this.onStatusCallback?.({
      active: true,
      hasStream: false,
      engine: 'Interactive Cursor Gaze (Simulated)',
    });
  }

  public stop() {
    this.isRunning = false;
    this.lastEmitTimeMs = 0;
    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }

    const wg = (window as any).webgazer;
    if (wg && this.webgazerInitialized) {
      try {
        wg.pause();
      } catch (e) {
        console.warn(e);
      }
    }

    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach(track => track.stop());
      this.mediaStream = null;
    }

    if (this.videoElement) {
      this.videoElement.srcObject = null;
    }

    this.onStatusCallback?.({ active: false, hasStream: false, engine: 'Stopped' });
  }

  private startProcessingLoop() {
    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
    }

    let lastTime = performance.now();

    const loop = async (currentTimestamp: number) => {
      if (!this.isRunning) return;

      const dt = currentTimestamp - lastTime;
      if (dt >= 32) {
        lastTime = currentTimestamp;

        if (this.engineType === 'simulated') {
          this.processSimulatedFrame(currentTimestamp);
        } else if (this.engineType === 'mediapipe3d') {
          await this.processMediaPipeFrame();
        } else if (this.engineType === 'irisVision') {
          this.processIrisVisionFrame(currentTimestamp);
        }
      }

      this.animationFrameId = requestAnimationFrame(loop);
    };

    this.animationFrameId = requestAnimationFrame(loop);
  }

  private async processMediaPipeFrame() {
    if (!this.videoElement || !this.faceMeshInstance || this.isProcessingFaceMesh) {
      if (!this.faceMeshInstance && !this.faceMeshLoading) {
        await this.initMediaPipeFaceMesh();
      }
      return;
    }

    if (this.videoElement.readyState >= 2) {
      try {
        this.isProcessingFaceMesh = true;
        await this.faceMeshInstance.send({ image: this.videoElement });
      } catch (err) {
        console.warn('FaceMesh frame processing error:', err);
      } finally {
        this.isProcessingFaceMesh = false;
      }
    }
  }

  private processIrisVisionFrame(timestamp: number) {
    if (!this.videoElement || !this.mediaStream) return;

    const width = this.canvasElement.width;
    const height = this.canvasElement.height;
    const ctx = this.canvasCtx!;

    ctx.drawImage(this.videoElement, 0, 0, width, height);
    const frameData = ctx.getImageData(0, 0, width, height);
    const data = frameData.data;

    const leftSocket = this.findPupilInSocket(data, width, height, 0.22, 0.44, 0.26, 0.46);
    const rightSocket = this.findPupilInSocket(data, width, height, 0.56, 0.78, 0.26, 0.46);

    const leftDetected = leftSocket.detected;
    const rightDetected = rightSocket.detected;
    const valid = leftDetected && rightDetected && !leftSocket.blink && !rightSocket.blink;

    let normX = 0.5;
    let normY = 0.5;
    let confidence = 0.85;

    if (valid) {
      const avgPupilNormX = 1.0 - (leftSocket.pupilX + rightSocket.pupilX) / 2;
      const avgPupilNormY = (leftSocket.pupilY + rightSocket.pupilY) / 2;
      this.lastRawIrisX = avgPupilNormX;
      this.lastRawIrisY = avgPupilNormY;

      normX = (avgPupilNormX - 0.5) * this.calibration.scaleX * this.sensitivityFactor + 0.5 + this.calibration.offsetX;
      normY = (avgPupilNormY - 0.5) * this.calibration.scaleY * this.sensitivityFactor + 0.5 + this.calibration.offsetY;

      normX = Math.max(0.01, Math.min(0.99, normX));
      normY = Math.max(0.01, Math.min(0.99, normY));
      confidence = Math.min(1.0, (leftSocket.contrast + rightSocket.contrast) / 100);
    } else {
      normX = this.lastX;
      normY = this.lastY;
      confidence = 0.15;
    }

    const leftEyeData: OcularEyeData = {
      detected: leftDetected,
      pupilX: leftSocket.pupilX,
      pupilY: leftSocket.pupilY,
      blink: leftSocket.blink,
    };

    const rightEyeData: OcularEyeData = {
      detected: rightDetected,
      pupilX: rightSocket.pupilX,
      pupilY: rightSocket.pupilY,
      blink: rightSocket.blink,
    };

    this.emitGaze(normX, normY, valid, confidence, timestamp, 'IrisVision', leftEyeData, rightEyeData);
  }

  private findPupilInSocket(
    data: Uint8ClampedArray,
    imgWidth: number,
    imgHeight: number,
    minXFrac: number,
    maxXFrac: number,
    minYFrac: number,
    maxYFrac: number
  ) {
    const startX = Math.floor(imgWidth * minXFrac);
    const endX = Math.floor(imgWidth * maxXFrac);
    const startY = Math.floor(imgHeight * minYFrac);
    const endY = Math.floor(imgHeight * maxYFrac);

    let minLum = 255;
    let maxLum = 0;
    let sumX = 0;
    let sumY = 0;
    let darkPixelCount = 0;

    for (let y = startY; y < endY; y += 2) {
      for (let x = startX; x < endX; x += 2) {
        const idx = (y * imgWidth + x) * 4;
        const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
        if (lum < minLum) minLum = lum;
        if (lum > maxLum) maxLum = lum;
      }
    }

    const contrast = maxLum - minLum;
    if (contrast < 28) {
      return { detected: false, blink: true, pupilX: 0.5, pupilY: 0.5, contrast };
    }

    const irisThreshold = minLum + contrast * 0.25;

    for (let y = startY; y < endY; y += 2) {
      for (let x = startX; x < endX; x += 2) {
        const idx = (y * imgWidth + x) * 4;
        const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
        if (lum <= irisThreshold) {
          sumX += x;
          sumY += y;
          darkPixelCount++;
        }
      }
    }

    if (darkPixelCount < 6) {
      return { detected: false, blink: true, pupilX: 0.5, pupilY: 0.5, contrast };
    }

    const avgX = sumX / darkPixelCount;
    const avgY = sumY / darkPixelCount;

    const socketWidth = endX - startX;
    const socketHeight = endY - startY;

    return {
      detected: true,
      blink: false,
      pupilX: (avgX - startX) / socketWidth,
      pupilY: (avgY - startY) / socketHeight,
      contrast,
    };
  }

  private processSimulatedFrame(timestamp: number) {
    const jitterX = (Math.random() - 0.5) * 0.008;
    const jitterY = (Math.random() - 0.5) * 0.008;

    const normX = Math.max(0.02, Math.min(0.98, this.simulatedGazeTarget.x + jitterX));
    const normY = Math.max(0.02, Math.min(0.98, this.simulatedGazeTarget.y + jitterY));

    const isRandomGap = Math.random() < 0.03;
    const valid = !isRandomGap;

    this.emitGaze(normX, normY, valid, valid ? 0.95 : 0.1, timestamp, 'Simulated');
  }

  private emitGaze(
    normX: number,
    normY: number,
    valid: boolean,
    confidence: number,
    timestamp: number,
    engine: 'WebGazer' | 'IrisVision' | 'Simulated' | 'MediaPipe3D',
    leftEye?: OcularEyeData,
    rightEye?: OcularEyeData
  ) {
    if (valid) {
      const stabilized = this.stabilizer.update(normX, normY);
      this.lastX = stabilized.x;
      this.lastY = stabilized.y;
    }

    if (!valid) {
      this.consecutiveInvalidCount++;
      if (this.consecutiveInvalidCount >= 3 && !this.inInterruption) {
        this.inInterruption = true;
        this.interruptionStartTime = timestamp;
        this.interruptionReason = 'Blink / Iris tracking interruption';
      }
    } else {
      if (this.inInterruption) {
        const gapDurationMs = timestamp - this.interruptionStartTime;
        if (gapDurationMs >= 100) {
          const interruption: InterruptionEvent = {
            start: Number((this.interruptionStartTime / 1000).toFixed(2)),
            end: Number((timestamp / 1000).toFixed(2)),
            duration: Number((gapDurationMs / 1000).toFixed(2)),
            reason: this.interruptionReason,
          };
          this.onInterruptionCallback?.(interruption);
        }
        this.inInterruption = false;
      }
      this.consecutiveInvalidCount = 0;
    }

    const nowMs = performance.now();
    if (nowMs - this.lastEmitTimeMs < 32) {
      return;
    }
    this.lastEmitTimeMs = nowMs;

    const point: GazePoint = {
      t: timestamp,
      videoTime: 0,
      x: this.lastX,
      y: this.lastY,
      valid,
      confidence,
      leftEye,
      rightEye,
      trackingEngine: engine,
      yawDeg: this.lastYawDeg,
      pitchDeg: this.lastPitchDeg,
    };

    this.onGazeCallback?.(point);
  }
}
