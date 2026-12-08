import React, { useState, useRef, useEffect } from 'react';
import { AssessmentSession, GazePoint, InterruptionEvent } from '../types';
import { extractFeaturesFromGaze, calculateSQI } from '../services/featureExtractor';
import { api } from '../services/api';
import {
  Radio,
  FileSpreadsheet,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Eye,
  Activity,
  Cpu,
  Layers,
  Flame,
  ArrowRight,
  Bluetooth,
  Link,
  ShieldCheck,
  Play,
  RotateCcw,
  ExternalLink,
  Download,
  Loader2,
  Sparkles,
} from 'lucide-react';
import { RealEyeService, RealEyeStudySummary } from '../services/realeyeService';
import { TurtleWatchLogo } from './TurtleWatchLogo';

interface RealEyeIntegrationProps {
  onSessionRegistered: (session: AssessmentSession) => void;
  researchCollectionEnabled: boolean;
}

export const RealEyeIntegration: React.FC<RealEyeIntegrationProps> = ({ onSessionRegistered, researchCollectionEnabled }) => {
  const [pendingImport, setPendingImport] = useState<AssessmentSession | null>(null);
  const [importStatus, setImportStatus] = useState('');
  const [activeSubTab, setActiveSubTab] = useState<'hardware' | 'csv-importer' | 'api-connect'>('hardware');

  // RealEye CSV Import State
  const [importedFilename, setImportedFilename] = useState<string | null>(null);
  const [importedGazePoints, setImportedGazePoints] = useState<GazePoint[]>([]);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [importSummary, setImportSummary] = useState<{
    totalSamples: number;
    validSamples: number;
    sqiScore: number;
    predictedClass: string;
    dwellSd: number;
    inferenceError?: string;
  } | null>(null);

  // Visualization toggles for the imported RealEye gaze
  const [showHeatmap, setShowHeatmap] = useState<boolean>(true);
  const [showScanpath, setShowScanpath] = useState<boolean>(true);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // RealEye API Setup State
  const [realEyeApiKey, setRealEyeApiKey] = useState<string>(() => RealEyeService.getStoredToken());
  const [realEyeStudyId, setRealEyeStudyId] = useState<string>('study_ud_adhd_2026');
  const [participantToken, setParticipantToken] = useState<string>('PT-REALEYE-01');
  const [apiConnected, setApiConnected] = useState<boolean>(false);
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [isFetchingData, setIsFetchingData] = useState<boolean>(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [studiesList, setStudiesList] = useState<RealEyeStudySummary[]>([]);

  // Turtle-Watch Hardware Telemetry State
  const [bleConnected, setBleConnected] = useState<boolean>(false);
  const [movementIntensity, setMovementIntensity] = useState<number>(32);
  const [heartRateBpm, setHeartRateBpm] = useState<number>(82);
  const imuCanvasRef = useRef<HTMLCanvasElement>(null);
  const ppgCanvasRef = useRef<HTMLCanvasElement>(null);
  const imuBufferRef = useRef<Array<{ ax: number; ay: number; az: number }>>([]);
  const ppgBufferRef = useRef<number[]>([]);
  const phaseRef = useRef<number>(0);

  // Draw Waveforms for Hardware
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (activeSubTab === 'hardware') {
      interval = setInterval(() => {
        phaseRef.current += 0.1;
        const p = phaseRef.current;
        const fidgetMultiplier = movementIntensity / 40;
        const ax = Math.sin(p * 1.8) * 0.4 * fidgetMultiplier + (Math.random() - 0.5) * 0.15;
        const ay = Math.cos(p * 1.2) * 0.6 * fidgetMultiplier + (Math.random() - 0.5) * 0.15;
        const az = 1.0 + Math.sin(p * 0.8) * 0.25 * fidgetMultiplier + (Math.random() - 0.5) * 0.1;

        imuBufferRef.current.push({ ax, ay, az });
        if (imuBufferRef.current.length > 150) imuBufferRef.current.shift();

        const bpmFreq = (heartRateBpm / 60) * Math.PI * 2;
        const t = (Date.now() / 1000) * bpmFreq;
        const rawPulse = Math.sin(t) * 0.7 + Math.sin(t * 2 + 1.2) * 0.35 + Math.sin(t * 3) * 0.1;
        ppgBufferRef.current.push(rawPulse);
        if (ppgBufferRef.current.length > 200) ppgBufferRef.current.shift();

        // Render IMU
        const imuCanvas = imuCanvasRef.current;
        if (imuCanvas) {
          const ctx = imuCanvas.getContext('2d');
          if (ctx) {
            const w = imuCanvas.width;
            const h = imuCanvas.height;
            ctx.fillStyle = '#090d16';
            ctx.fillRect(0, 0, w, h);
            ctx.strokeStyle = '#1e293b';
            ctx.beginPath();
            ctx.moveTo(0, h / 2);
            ctx.lineTo(w, h / 2);
            ctx.stroke();

            const data = imuBufferRef.current;
            if (data.length > 1) {
              const step = w / 150;
              // Ax
              ctx.strokeStyle = '#EF4444';
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              data.forEach((d, i) => {
                const x = i * step;
                const y = h / 2 - d.ax * 35;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              });
              ctx.stroke();

              // Ay
              ctx.strokeStyle = '#10B981';
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              data.forEach((d, i) => {
                const x = i * step;
                const y = h / 2 - d.ay * 35;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              });
              ctx.stroke();

              // Az
              ctx.strokeStyle = '#06B6D4';
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              data.forEach((d, i) => {
                const x = i * step;
                const y = h / 2 - (d.az - 1.0) * 35;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              });
              ctx.stroke();
            }
          }
        }

        // Render PPG
        const ppgCanvas = ppgCanvasRef.current;
        if (ppgCanvas) {
          const ctx = ppgCanvas.getContext('2d');
          if (ctx) {
            const w = ppgCanvas.width;
            const h = ppgCanvas.height;
            ctx.fillStyle = '#090d16';
            ctx.fillRect(0, 0, w, h);
            ctx.strokeStyle = '#1e293b';
            ctx.beginPath();
            ctx.moveTo(0, h / 2);
            ctx.lineTo(w, h / 2);
            ctx.stroke();

            const ppgData = ppgBufferRef.current;
            if (ppgData.length > 1) {
              const step = w / 200;
              ctx.strokeStyle = '#F43F5E';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ppgData.forEach((val, i) => {
                const x = i * step;
                const y = h / 2 - val * 45;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              });
              ctx.stroke();
            }
          }
        }
      }, 30);
    }
    return () => clearInterval(interval);
  }, [activeSubTab, movementIntensity, heartRateBpm]);

  // Render RealEye Heatmap and Scanpath Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || importedGazePoints.length === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // 1. Draw Thermal Heatmap
    if (showHeatmap) {
      importedGazePoints.forEach(p => {
        if (!p.valid) return;
        const hx = p.x * w;
        const hy = p.y * h;
        const rad = 42;

        const grad = ctx.createRadialGradient(hx, hy, 0, hx, hy, rad);
        grad.addColorStop(0, 'rgba(239, 68, 68, 0.40)');
        grad.addColorStop(0.35, 'rgba(245, 158, 11, 0.25)');
        grad.addColorStop(0.7, 'rgba(16, 185, 129, 0.12)');
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(hx, hy, rad, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // 2. Draw Scanpath Trajectory & Fixation Nodes
    if (showScanpath && importedGazePoints.length > 1) {
      ctx.lineWidth = 1.8;
      const sampled = importedGazePoints.filter((_, i) => i % 2 === 0);
      for (let i = 1; i < sampled.length; i++) {
        const p1 = sampled[i - 1];
        const p2 = sampled[i];
        if (!p1.valid || !p2.valid) continue;

        ctx.strokeStyle = 'rgba(6, 182, 212, 0.55)';
        ctx.beginPath();
        ctx.moveTo(p1.x * w, p1.y * h);
        ctx.lineTo(p2.x * w, p2.y * h);
        ctx.stroke();
      }

      // Draw Fixation Circles
      const fixations = sampled.filter((_, i) => i % 6 === 0);
      fixations.forEach((f, idx) => {
        if (!f.valid) return;
        const fx = f.x * w;
        const fy = f.y * h;

        ctx.fillStyle = 'rgba(6, 182, 212, 0.4)';
        ctx.strokeStyle = '#06B6D4';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(fx, fy, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 8px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(idx + 1), fx, fy);
      });
    }
  }, [importedGazePoints, showHeatmap, showScanpath]);

  // RealEye CSV / TSV Parsing Engine
  const parseRealEyeData = async (rawText: string, filename: string, isSample = false) => {
    setIsProcessing(true);
    setPendingImport(null);
    setImportStatus('');
    try {
      const lines = rawText.split('\n').filter(l => l.trim().length > 0);
      if (lines.length < 2) throw new Error('File has no data rows');

      const headerLine = lines[0].toLowerCase();
      const delimiter = headerLine.includes('\t') ? '\t' : ',';
      const headers = headerLine.split(delimiter).map(h => h.trim().replace(/['"]/g, ''));

      // Find indices of standard RealEye export columns
      const timeIdx = headers.findIndex(h => h.includes('time') || h.includes('timestamp'));
      const xIdx = headers.findIndex(h => h === 'fpogx' || h === 'gaze_x' || h === 'point_x' || h.includes('x'));
      const yIdx = headers.findIndex(h => h === 'fpogy' || h === 'gaze_y' || h === 'point_y' || h.includes('y'));
      const validIdx = headers.findIndex(h => h.includes('valid') || h.includes('quality') || h.includes('fpogv'));

      if (xIdx === -1 || yIdx === -1) {
        throw new Error('Could not identify Gaze X / Gaze Y columns in RealEye export.');
      }

      const points: GazePoint[] = [];
      let validCount = 0;

      for (let i = 1; i < lines.length; i++) {
        const parts = lines[i].split(delimiter);
        if (parts.length <= Math.max(xIdx, yIdx)) continue;

        let rawX = parseFloat(parts[xIdx]);
        let rawY = parseFloat(parts[yIdx]);

        if (isNaN(rawX) || isNaN(rawY)) continue;

        // If coordinates are in pixels (e.g. 1920x1080), normalize to [0, 1]
        if (rawX > 1.5) rawX = rawX / 1920;
        if (rawY > 1.5) rawY = rawY / 1080;

        // Clamp to screen bounds
        const x = Math.max(0.01, Math.min(0.99, rawX));
        const y = Math.max(0.01, Math.min(0.99, rawY));

        let isValid = true;
        if (validIdx !== -1) {
          const valStr = parts[validIdx]?.trim().toLowerCase();
          isValid = valStr === '1' || valStr === 'true' || valStr === 'valid';
        }
        if (isValid) validCount++;

        const t = timeIdx !== -1 ? parseFloat(parts[timeIdx]) || i * 33 : i * 33;

        points.push({
          x,
          y,
          t,
          videoTime: Math.floor(t / 1000),
          valid: isValid,
          confidence: isValid ? 0.95 : 0.0,
          trackingEngine: 'RealEye',
        });
      }

      if (points.length === 0) throw new Error('No valid gaze points could be parsed.');

      const durationSec = Math.max(10, Math.round(points[points.length - 1].t / 1000) || 60);
      const validSec = (validCount / points.length) * durationSec;
      const sqi = calculateSQI(durationSec, validSec, 1.2);

      const interruptions: InterruptionEvent[] = [];
      const extractedFeatures = extractFeaturesFromGaze(points, interruptions, durationSec);

      const inferenceError = 'RealEye imports do not establish compatibility with the fitted BALLADEER protocol.';

      setImportedFilename(filename);
      setImportedGazePoints(points);
      setImportSummary({
        totalSamples: points.length,
        validSamples: validCount,
        sqiScore: sqi.score,
        predictedClass: 'Unavailable',
        dwellSd: extractedFeatures.et_dwell_sd_s,
        inferenceError,
      });

      const newSession: AssessmentSession = {
        id: `REALEYE-${Date.now().toString(36).toUpperCase()}`,
        participantId: '',
        participantAge: 0,
        participantGender: 'M',
        clinicalGroup: 'Unknown',
        status: 'COMPLETED',
        taskProtocol: 'video-testbed',
        videoId: 'HNXxJIhVALI',
        videoTitle: 'RealEye Supervisor Verified Eye Tracking',
        createdAt: new Date().toISOString(),
        durationSeconds: durationSec,
        validGazeSeconds: validSec,
        totalGazeSamples: points.length,
        interruptionCount: 2,
        longestGapSeconds: 1.2,
        sqi,
        extractedFeatures,
        evidenceCategory: 'incompatible_blocked',
        inferenceError,
        interruptions,
        gazePointsSummary: points.slice(-180).map(p => ({
          t: p.t,
          x: Number(p.x.toFixed(3)),
          y: Number(p.y.toFixed(3)),
          valid: p.valid,
        })),
      };

      if (!isSample && researchCollectionEnabled) setPendingImport(newSession);
    } catch (err: any) {
      setApiError(`RealEye File Parsing Error: ${err.message}`);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSaveImport = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!pendingImport || isProcessing) return;
    const fields = new FormData(event.currentTarget);
    const participantId = String(fields.get('participantId')).trim();
    const participantAge = Number(fields.get('participantAge'));
    setIsProcessing(true);
    setImportStatus('');
    try {
      const saved = await api.saveSession({
        ...pendingImport,
        participantId,
        participantAge,
        participantGender: fields.get('participantGender') === 'F' ? 'F' : 'M',
      }, fields.get('consentAcknowledged') === 'on');
      setPendingImport(null);
      setImportStatus('Consented import saved.');
      onSessionRegistered(saved);
    } catch (error) {
      setImportStatus(error instanceof Error ? error.message : 'Unable to save the import.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = event => {
      const text = event.target?.result as string;
      parseRealEyeData(text, file.name);
    };
    reader.readAsText(file);
  };

  const handleLoadSampleRealEyeData = () => {
    // Generate realistic RealEye sample data string
    const sampleRows = ['Time,FPOGX,FPOGY,FPOGD,FPOGV'];
    let curX = 0.5;
    let curY = 0.5;
    for (let i = 0; i < 450; i++) {
      const t = i * 33;
      if (i % 25 === 0) {
        curX = 0.2 + Math.random() * 0.6;
        curY = 0.25 + Math.random() * 0.5;
      }
      const x = (curX + (Math.random() - 0.5) * 0.04).toFixed(4);
      const y = (curY + (Math.random() - 0.5) * 0.04).toFixed(4);
      const d = (0.2 + Math.random() * 0.3).toFixed(3);
      const v = Math.random() > 0.08 ? 1 : 0;
      sampleRows.push(`${t},${x},${y},${d},${v}`);
    }
    parseRealEyeData(sampleRows.join('\n'), 'realeye_study_sample_gaze.csv', true);
  };

  const handleVerifyRealEyeApi = async () => {
    if (!realEyeApiKey.trim()) {
      setApiError('Please enter a RealEye API access token.');
      return;
    }
    setIsVerifying(true);
    setApiError(null);
    try {
      const res = await RealEyeService.verifyConnection(realEyeApiKey);
      if (res.connected) {
        setApiConnected(true);
        if (res.studies && res.studies.length > 0) {
          setStudiesList(res.studies);
          setRealEyeStudyId(res.studies[0].id);
        }
      } else {
        setApiConnected(false);
        setApiError(res.error || 'Failed to authenticate with RealEye.io');
      }
    } catch (err: any) {
      setApiConnected(false);
      setApiError(err.message || 'API verification failed');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleFetchStudyGazeFromApi = async () => {
    if (!realEyeStudyId.trim()) {
      setApiError('Please provide a RealEye Study ID.');
      return;
    }
    setIsFetchingData(true);
    setApiError(null);
    try {
      const res = await RealEyeService.downloadStudyResults(realEyeStudyId, realEyeApiKey);
      if (res.success && res.csvText) {
        await parseRealEyeData(res.csvText, `realeye_${realEyeStudyId}_export.csv`);
        setActiveSubTab('csv-importer');
      } else {
        setApiError(res.error || 'Failed to download study results from RealEye.io API');
      }
    } catch (err: any) {
      setApiError(err.message || 'Failed to fetch gaze data');
    } finally {
      setIsFetchingData(false);
    }
  };

  return (
    <div className="w-full max-w-7xl mx-auto space-y-8">
      {/* Page Title & Navigation */}
      <div className="bg-white dark:bg-[#101D16] p-6 rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] flex items-center justify-center shrink-0">
            <TurtleWatchLogo className="w-8 h-8" />
          </div>
          <div>
            <div className="text-xs font-mono text-[#3F7D35] dark:text-[#34D399] font-semibold">
              Multimodal Acquisition & Companion Unit
            </div>
            <h1 className="text-xl font-bold tracking-tight text-[#1E3E29] dark:text-white mt-0.5">
              Turtle-Watch Hardware Companion & RealEye Sensors
            </h1>
            <p className="text-xs text-[#53685B] dark:text-slate-400 mt-0.5">
              Inspect the ENPR 402 wearable motion/pulse architecture, stream BLE actigraphy, or import external RealEye gaze logs.
            </p>
          </div>
        </div>

        {/* Subtabs */}
        <div className="flex flex-wrap gap-1 p-1 bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl text-xs font-medium shrink-0">
          <button
            type="button"
            onClick={() => setActiveSubTab('hardware')}
            className={`px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              activeSubTab === 'hardware'
                ? 'bg-[#1E3E29] dark:bg-[#3F7D35] text-white font-semibold'
                : 'text-[#53685B] dark:text-slate-400 hover:text-[#14241B] dark:hover:text-white'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>Turtle-Watch Unit</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('csv-importer')}
            className={`px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              activeSubTab === 'csv-importer'
                ? 'bg-[#1E3E29] dark:bg-[#3F7D35] text-white font-semibold'
                : 'text-[#53685B] dark:text-slate-400 hover:text-[#14241B] dark:hover:text-white'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>RealEye CSV</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('api-connect')}
            className={`px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              activeSubTab === 'api-connect'
                ? 'bg-[#1E3E29] dark:bg-[#3F7D35] text-white font-semibold'
                : 'text-[#53685B] dark:text-slate-400 hover:text-[#14241B] dark:hover:text-white'
            }`}
          >
            <Link className="w-3.5 h-3.5" />
            <span>RealEye API</span>
          </button>
        </div>
      </div>

      {/* SUBTAB 1: REALEYE CSV IMPORTER */}
      {activeSubTab === 'csv-importer' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  RealEye.io Raw Gaze File Importer
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Directly ingest CSV / TSV gaze logs exported from your supervisor’s RealEye dashboard. Automatically computes SQI, extracts 16 attention biomarkers, and registers the patient record.
                </p>
              </div>

              <button
                onClick={handleLoadSampleRealEyeData}
                className="px-3.5 py-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 rounded-lg border border-emerald-200 dark:border-emerald-800 transition-colors whitespace-nowrap"
              >
                Load RealEye Sample Dataset
              </button>
            </div>

            {/* Upload Box */}
            <div className="border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-2xl p-8 text-center hover:border-emerald-500 transition-colors flex flex-col items-center justify-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <FileSpreadsheet className="w-6 h-6" />
              </div>
              <div>
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  Drag & Drop RealEye Raw Gaze CSV or TSV
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Recognizes FPOGX, FPOGY, FPOGD, GazeX, GazeY, and validity timestamps
                </p>
              </div>

              <label className="cursor-pointer px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-100 rounded-lg transition-colors shadow-sm">
                <span>Select RealEye File</span>
                <input
                  type="file"
                  accept=".csv,.tsv,.txt"
                  disabled={!researchCollectionEnabled}
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
            </div>

            {/* Imported File Summary */}
            {importSummary && (
              <div className="p-4 rounded-xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-300 dark:border-emerald-800 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span className="font-bold text-xs font-mono text-emerald-900 dark:text-emerald-200">
                      PARSED: {importedFilename}
                    </span>
                  </div>
                  <span className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400">
                    ASSESSMENT PREVIEW
                  </span>
                </div>
                {pendingImport && (
                  <form onSubmit={handleSaveImport} className="space-y-3 text-xs">
                    <div className="flex flex-wrap gap-3">
                      <label>Patient ID <input className="rounded border px-2 py-1 dark:bg-slate-900" name="participantId" required /></label>
                      <label>Age <input className="rounded border px-2 py-1 dark:bg-slate-900" type="number" name="participantAge" min="1" max="120" required /></label>
                      <label>Gender <select className="rounded border px-2 py-1 dark:bg-slate-900" name="participantGender"><option value="M">Male</option><option value="F">Female</option></select></label>
                    </div>
                    <label className="flex gap-2"><input type="checkbox" name="consentAcknowledged" required />The study team verified consent for this participant and recording.</label>
                    <button type="submit" disabled={isProcessing} className="rounded-lg bg-emerald-700 px-3 py-2 text-white">Save Consented Import</button>
                  </form>
                )}
                {importStatus && <p role="status" className="text-xs">{importStatus}</p>}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                  <div className="p-2.5 bg-white dark:bg-slate-900 rounded-lg border border-emerald-100 dark:border-emerald-900">
                    <div className="text-[10px] text-slate-400 font-mono">Total Points</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-white text-sm mt-0.5">
                      {importSummary.totalSamples}
                    </div>
                  </div>

                  <div className="p-2.5 bg-white dark:bg-slate-900 rounded-lg border border-emerald-100 dark:border-emerald-900">
                    <div className="text-[10px] text-slate-400 font-mono">SQI Rating</div>
                    <div className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-sm mt-0.5">
                      {importSummary.sqiScore}
                    </div>
                  </div>

                  <div className="p-2.5 bg-white dark:bg-slate-900 rounded-lg border border-emerald-100 dark:border-emerald-900">
                    <div className="text-[10px] text-slate-400 font-mono">Dwell SD (s)</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-white text-sm mt-0.5">
                      {importSummary.dwellSd}s
                    </div>
                  </div>

                  <div className="p-2.5 bg-white dark:bg-slate-900 rounded-lg border border-emerald-100 dark:border-emerald-900">
                    <div className="text-[10px] text-slate-400 font-mono">ML Screen Class</div>
                    <div className="font-mono font-bold text-amber-600 dark:text-amber-400 text-sm mt-0.5">
                      {importSummary.predictedClass}
                    </div>
                  </div>
                </div>

                {importSummary.inferenceError && (
                  <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <span>
                      <strong>ML Service Unavailable:</strong> {importSummary.inferenceError}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Visual Gaze Map & Scanpath Canvas from RealEye Data */}
          {importedGazePoints.length > 0 && (
            <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    RealEye Gaze Visualizer: Thermal Heatmap & Scanpath
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Rendered directly from the parsed RealEye coordinate stream
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setShowHeatmap(!showHeatmap)}
                    className={`flex items-center gap-1 px-3 py-1 text-xs rounded-lg font-mono font-bold transition-colors ${
                      showHeatmap
                        ? 'bg-amber-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                    }`}
                  >
                    <Flame className="w-3.5 h-3.5" />
                    <span>Heatmap {showHeatmap ? 'ON' : 'OFF'}</span>
                  </button>

                  <button
                    onClick={() => setShowScanpath(!showScanpath)}
                    className={`flex items-center gap-1 px-3 py-1 text-xs rounded-lg font-mono font-bold transition-colors ${
                      showScanpath
                        ? 'bg-cyan-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Scanpath {showScanpath ? 'ON' : 'OFF'}</span>
                  </button>
                </div>
              </div>

              <div className="relative aspect-video w-full bg-black rounded-xl overflow-hidden border border-slate-800">
                <iframe
                  title="RealEye Video Stimulus Reference"
                  className="w-full h-full pointer-events-none opacity-40"
                  src={`https://www.youtube-nocookie.com/embed/HNXxJIhVALI?controls=0&mute=1&loop=1`}
                />
                <canvas
                  ref={canvasRef}
                  width={800}
                  height={450}
                  className="absolute inset-0 w-full h-full pointer-events-none z-10"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 2: REALEYE API & STUDY CONNECT */}
      {activeSubTab === 'api-connect' && (
        <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
          <div className="border-b border-slate-100 dark:border-slate-800 pb-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Supervisor’s RealEye License & Study Connection
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Configure your supervisor’s RealEye API credentials to pull live test results directly from the cloud.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-4">
              {/* Connection Banner */}
              <div className={`p-3 rounded-xl border text-xs flex items-center justify-between ${
                apiConnected
                  ? 'bg-[#EDF6EB] dark:bg-[#142D1B]/60 border-[#3F7D35] text-[#295723] dark:text-[#A7F3D0]'
                  : 'bg-[#F6F8F6] dark:bg-[#0A120E] border-[#DCE5DE] dark:border-[#21382B] text-[#14241B] dark:text-slate-300'
              }`}>
                <span className="font-semibold">
                  {apiConnected ? 'Connected to RealEye.io Cloud Study' : 'Ready for RealEye API Key'}
                </span>
                {apiConnected && (
                  <span className="font-mono text-xs text-[#3F7D35] dark:text-[#34D399] font-semibold">
                    {studiesList.length} Studies Synced
                  </span>
                )}
              </div>

              {apiError && (
                <div className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-xl text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{apiError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#14241B] dark:text-slate-300 mb-1">
                  Supervisor API Access Token
                </label>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={realEyeApiKey}
                    onChange={e => setRealEyeApiKey(e.target.value)}
                    placeholder="re_live_••••••••••••••••"
                    className="flex-1 px-3 py-2 text-xs bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-lg text-[#14241B] dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-[#1E3E29]/40"
                  />
                  <button
                    type="button"
                    onClick={handleVerifyRealEyeApi}
                    disabled={isVerifying}
                    className="px-3.5 py-2 text-xs font-bold text-white bg-[#1E3E29] hover:bg-[#152E1E] disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 shrink-0"
                  >
                    {isVerifying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                    <span>{isVerifying ? 'Verifying...' : 'Verify & Connect'}</span>
                  </button>
                </div>
                <span className="text-[11px] text-[#53685B] dark:text-slate-400 mt-1 block">
                  Found in your RealEye account at <strong>realeye.io/settings/api</strong>.
                </span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Select Study
                </label>
                {studiesList.length > 0 ? (
                  <select
                    value={realEyeStudyId}
                    onChange={e => setRealEyeStudyId(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-1 focus:ring-cyan-500"
                  >
                    {studiesList.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.id})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={realEyeStudyId}
                    onChange={e => setRealEyeStudyId(e.target.value)}
                    placeholder="e.g. study_ud_adhd_2026"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-1 focus:ring-cyan-500"
                  />
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Participant Test ID / Token
                </label>
                <input
                  type="text"
                  value={participantToken}
                  onChange={e => setParticipantToken(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-1 focus:ring-cyan-500"
                />
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleFetchStudyGazeFromApi}
                  disabled={isFetchingData || !realEyeApiKey}
                  className="flex-1 py-2.5 px-4 text-xs font-bold text-white bg-slate-900 dark:bg-white dark:text-slate-900 rounded-xl hover:bg-slate-800 dark:hover:bg-slate-100 disabled:opacity-50 transition-colors shadow-sm flex items-center justify-center gap-2"
                >
                  {isFetchingData ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  <span>{isFetchingData ? 'Fetching from Cloud...' : 'Fetch & Ingest Study Results'}</span>
                </button>
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/40 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-cyan-600 dark:text-cyan-400" />
                <h3 className="font-bold text-xs uppercase font-mono tracking-wider text-slate-900 dark:text-white">
                  RealEye License Capabilities
                </h3>
              </div>
              <ul className="text-xs text-slate-600 dark:text-slate-300 space-y-2">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>Access to RealEye.io 60 Hz webcam tracking algorithms</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>Automated cloud participant recruitment and calibration</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>Direct CSV export with fixation durations & pupil dilation</span>
                </li>
              </ul>
              <div className="p-3 bg-[#EDF6EB] dark:bg-[#142D1B]/50 rounded-xl border border-[#B8DCB2] dark:border-[#285430] text-xs text-[#295723] dark:text-[#A7F3D0] space-y-1.5">
                <div className="font-semibold">Free Trial Option</div>
                <p className="text-[11px] leading-relaxed">
                  RealEye.io provides a <strong>7-Day Free Trial</strong> supporting up to 5 test participants, webcam calibration, and CSV export.
                </p>
                <a
                  href="https://www.realeye.io"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block text-[11px] font-bold text-[#1E3E29] dark:text-[#34D399] underline"
                >
                  Create Free RealEye Account →
                </a>
              </div>

              <div className="p-3 bg-white dark:bg-[#101D16] rounded-xl border border-[#DCE5DE] dark:border-[#21382B] space-y-2">
                <span className="text-[11px] text-[#53685B] dark:text-slate-400 font-mono block break-all">
                  Participant Test URL: https://app.realeye.io/test/{realEyeStudyId}/?token={participantToken}
                </span>
                <a
                  href={`https://app.realeye.io/test/${realEyeStudyId}/?token=${participantToken}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1E3E29] hover:bg-[#152E1E] rounded-lg transition-colors"
                >
                  <span>Launch RealEye Runner</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 3: TURTLE-WATCH WEARABLE HARDWARE COMPANION */}
      {activeSubTab === 'hardware' && (
        <div className="space-y-6">
          <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono font-bold text-amber-900 dark:text-amber-200">
              EVIDENCE CATEGORY 4 · SIMULATED WEARABLE MEASUREMENTS (ENPR 402 HARDWARE PREVIEW)
            </span>
            <span className="text-amber-800/90 dark:text-amber-300/90">
              Live IMU and PPG traces below are synthetic hardware-preview waveforms and are not fed into the deployed BALLADEER ML models.
            </span>
          </div>

          {/* 3-Panel Engineering Specification Grid mirroring the Turtle-Watch Engineering Figure */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Panel 1: Component Stack */}
            <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] overflow-hidden flex flex-col">
              <div className="px-4 py-3 bg-[#1E3E29] text-white">
                <h2 className="text-xs font-bold tracking-tight">1. Component Stack</h2>
                <div className="text-[11px] text-white/80">Exploded Internal Sensor Layout</div>
              </div>
              <div className="p-4 space-y-2.5 text-xs flex-1">
                <div className="flex justify-between gap-2 pb-2 border-b border-[#DCE5DE]/70 dark:border-[#21382B]">
                  <span className="font-semibold text-[#14241B] dark:text-white">PPG Optical Pulse</span>
                  <span className="font-mono text-[#3F7D35] dark:text-[#34D399] text-right">MAX30102 (100 Hz)</span>
                </div>
                <div className="flex justify-between gap-2 pb-2 border-b border-[#DCE5DE]/70 dark:border-[#21382B]">
                  <span className="font-semibold text-[#14241B] dark:text-white">6-Axis Motion IMU</span>
                  <span className="font-mono text-[#1E3E29] dark:text-[#2EB872] text-right">LSM6DSOX (50 Hz)</span>
                </div>
                <div className="flex justify-between gap-2 pb-2 border-b border-[#DCE5DE]/70 dark:border-[#21382B]">
                  <span className="font-semibold text-[#14241B] dark:text-white">Wireless Radio</span>
                  <span className="font-mono text-[#53685B] dark:text-slate-300 text-right">Bluefruit LE SPI</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="font-semibold text-[#14241B] dark:text-white">Microcontroller</span>
                  <span className="font-mono text-[#53685B] dark:text-slate-300 text-right">Adafruit CPX</span>
                </div>
                <p className="text-[11px] text-[#53685B] dark:text-slate-400 pt-2 leading-relaxed">
                  The MAX30102 sits inside the turtle head pointing inward toward the wrist, capturing 1-minute pulse averages matching BALLADEER smartwatch telemetry.
                </p>
              </div>
            </div>

            {/* Panel 2: Enclosure, Controls & Wrist Fit */}
            <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] overflow-hidden flex flex-col">
              <div className="px-4 py-3 bg-[#1E3E29] text-white">
                <h2 className="text-xs font-bold tracking-tight">2. Enclosure & Wrist Fit</h2>
                <div className="text-[11px] text-white/80">Child-Friendly Ergonomic Form</div>
              </div>
              <div className="p-4 space-y-2.5 text-xs flex-1">
                <div className="grid grid-cols-3 gap-2 text-center font-mono tabular-nums">
                  <div className="p-2.5 rounded-lg bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B]">
                    <div className="text-[10px] text-[#53685B] dark:text-slate-400">Width</div>
                    <div className="font-bold text-[#1E3E29] dark:text-white mt-0.5">≈ 50 mm</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B]">
                    <div className="text-[10px] text-[#53685B] dark:text-slate-400">Height</div>
                    <div className="font-bold text-[#1E3E29] dark:text-white mt-0.5">≈ 42 mm</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B]">
                    <div className="text-[10px] text-[#53685B] dark:text-slate-400">Thickness</div>
                    <div className="font-bold text-[#1E3E29] dark:text-white mt-0.5">≈ 21 mm</div>
                  </div>
                </div>
                <ul className="text-[11px] text-[#53685B] dark:text-slate-300 space-y-1.5 pt-1">
                  <li>3D-printed faceted moss-green turtle shell (<span className="font-mono">#3F7D35</span>) on dark pine woven Velcro strap</li>
                  <li>Physical <strong>Button A</strong> & <strong>Button B</strong> side push switches for event markers</li>
                  <li>Integrated CPX <strong>Status LED</strong> visible through the upper shell facet</li>
                </ul>
              </div>
            </div>

            {/* Panel 3: Power, Safety & Engineering Blueprint */}
            <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] overflow-hidden flex flex-col">
              <div className="px-4 py-3 bg-[#1E3E29] text-white">
                <h2 className="text-xs font-bold tracking-tight">3. Power & Phase 2 Integration</h2>
                <div className="text-[11px] text-white/80">External Charging · ENPR 402 Roadmap</div>
              </div>
              <div className="p-4 space-y-3 text-xs flex-1 flex flex-col justify-between">
                <div className="space-y-2 text-[11px] text-[#53685B] dark:text-slate-300">
                  <div className="flex justify-between pb-1.5 border-b border-[#DCE5DE]/70 dark:border-[#21382B]">
                    <span>Battery Compartment</span>
                    <span className="font-mono font-semibold text-[#14241B] dark:text-white">3.7 V · 500 mAh LiPo</span>
                  </div>
                  <div className="flex justify-between pb-1.5 border-b border-[#DCE5DE]/70 dark:border-[#21382B]">
                    <span>Charging Safety</span>
                    <span className="font-mono font-semibold text-[#3F7D35] dark:text-[#34D399]">External USB Charger</span>
                  </div>
                  <p className="leading-relaxed pt-1">
                    No exposed on-device charging port on the wearable shell. Phase 2 (ENPR 402) pairs live BLE wrist telemetry with the BALLADEER webcam games.
                  </p>
                </div>

              </div>
            </div>
          </div>

          {/* Live Telemetry Preview Bench */}
          <div className="bg-white dark:bg-[#101D16] p-6 rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#DCE5DE] dark:border-[#21382B] pb-4">
              <div>
                <h2 className="text-base font-bold text-[#1E3E29] dark:text-white">
                  Turtle-Watch Live Sensor Stream Bench (Phase 2 Preview)
                </h2>
                <p className="text-xs text-[#53685B] dark:text-slate-400 mt-0.5">
                  Interactive hardware-readiness testbed for LSM6DSOX 6-Axis IMU (50 Hz) and MAX30102 PPG Pulse Wave (100 Hz).
                </p>
              </div>

              <button
                type="button"
                onClick={() => setBleConnected(!bleConnected)}
                className={`flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  bleConnected
                    ? 'bg-[#EDF6EB] text-[#295723] dark:bg-[#142D1B] dark:text-[#34D399] border-[#3F7D35]'
                    : 'bg-[#3F7D35] text-white hover:bg-[#295723] border-transparent'
                }`}
              >
                <Bluetooth className="w-3.5 h-3.5" />
                <span>{bleConnected ? 'BLE Stream Active (3.84 V)' : 'Connect Web Bluetooth'}</span>
              </button>
            </div>

            {/* Interactive Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B]">
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="font-medium text-[#14241B] dark:text-slate-200">
                    Simulated Wrist Activity (IMU)
                  </span>
                  <span className="font-mono font-bold text-[#1E3E29] dark:text-[#2EB872] tabular-nums">
                    {movementIntensity}%
                  </span>
                </div>
                <input
                  type="range"
                  min="10"
                  max="100"
                  value={movementIntensity}
                  onChange={e => setMovementIntensity(Number(e.target.value))}
                  className="w-full accent-[#1E3E29] dark:accent-[#2EB872] cursor-pointer"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="font-medium text-[#14241B] dark:text-slate-200">
                    Simulated Optical Pulse (PPG)
                  </span>
                  <span className="font-mono font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                    {heartRateBpm} BPM
                  </span>
                </div>
                <input
                  type="range"
                  min="60"
                  max="130"
                  value={heartRateBpm}
                  onChange={e => setHeartRateBpm(Number(e.target.value))}
                  className="w-full accent-rose-600 cursor-pointer"
                />
              </div>
            </div>

            {/* Waveforms */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* IMU */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#14241B] dark:text-white">
                    LSM6DSOX Actigraphy / Fidgeting (50 Hz)
                  </span>
                  <div className="flex items-center gap-2.5 font-mono text-[11px]">
                    <span className="text-rose-500">Ax</span>
                    <span className="text-emerald-500">Ay</span>
                    <span className="text-cyan-500">Az</span>
                  </div>
                </div>
                <div className="h-32 bg-[#0A120E] rounded-xl overflow-hidden border border-[#21382B]">
                  <canvas ref={imuCanvasRef} width={600} height={128} className="w-full h-full" />
                </div>
              </div>

              {/* PPG */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#14241B] dark:text-white">
                    MAX30102 PPG Pulse Wave (100 Hz)
                  </span>
                  <span className="font-mono text-rose-500 text-xs font-bold tabular-nums">
                    {heartRateBpm} BPM
                  </span>
                </div>
                <div className="h-32 bg-[#0A120E] rounded-xl overflow-hidden border border-[#21382B]">
                  <canvas ref={ppgCanvasRef} width={600} height={128} className="w-full h-full" />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
