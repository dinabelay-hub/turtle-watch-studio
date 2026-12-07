import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { registerMeasurementEmulator } from './emulator/receiver.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

app.use(express.json({ limit: '50mb' }));

// Allow RealEye.io website testing testRunner embedding inside iframes
app.use((req: Request, res: Response, next) => {
  res.removeHeader('X-Frame-Options');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, DELETE, PUT');
  res.setHeader('Access-Control-Allow-Headers', '*');
  next();
});

// Simple robust file-based storage for research sessions
const DATA_DIR = process.env.TURTLE_DATA_DIR ? path.resolve(process.env.TURTLE_DATA_DIR) : path.resolve(__dirname, 'data');
const SESSIONS_FILE = path.resolve(DATA_DIR, 'sessions.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Initial seed benchmark data aligned with the BALLADEER findings in the paper
const initialSeedSessions = [
  {
    id: "SES-2026-101",
    participantId: "P-BAL-042",
    participantAge: 11,
    participantGender: "M",
    clinicalGroup: "ADHD",
    status: "COMPLETED",
    videoId: "HNXxJIhVALI",
    videoTitle: "Focus & Attention Visual Stimulus",
    createdAt: new Date(Date.now() - 3600000 * 48).toISOString(),
    durationSeconds: 180,
    validGazeSeconds: 132,
    totalGazeSamples: 5400,
    interruptionCount: 28,
    longestGapSeconds: 4.8,
    sqi: {
      score: 0.62,
      rLoss: 0.26,
      cValid: 1.0,
      sStability: 0.92,
      rating: "ADEQUATE"
    },
    extractedFeatures: {
      et_dwell_mean_s: 0.38,
      et_dwell_sd_s: 0.49,
      et_dwell_cv: 1.29,
      et_dwell_max_s: 2.15,
      short_dwell_ratio: 0.44,
      et_row_sd: 1.12,
      spatial_entropy: 3.42,
      et_trans_dist_mean: 142.5,
      et_trans_dist_sd: 98.2,
      direction_entropy: 2.85,
      et_dwell_rate_change: -0.34,
      et_dwells_per_min_q1: 42.0,
      interruption_frequency_per_min: 9.3,
      mean_interruption_duration_s: 1.71
    },
    modelInference: {
      predictedClass: "ADHD",
      confidence: 0.81,
      probabilityADHD: 0.81,
      modelUsed: "Random Forest (Combined, Age-Adjusted)",
      shapTopContributions: [
        { feature: "et_dwell_sd_s", value: 0.49, impact: 0.28, direction: "ADHD" },
        { feature: "et_dwell_cv", value: 1.29, impact: 0.22, direction: "ADHD" },
        { feature: "et_dwell_rate_change", value: -0.34, impact: 0.19, direction: "ADHD" },
        { feature: "et_row_sd", value: 1.12, impact: -0.11, direction: "ADHD" }
      ]
    },
    interruptions: [
      { start: 24, end: 27, duration: 3.0, reason: "Gaze off-screen (Left)" },
      { start: 68, end: 72.8, duration: 4.8, reason: "Head displacement / lost tracking" },
      { start: 110, end: 112, duration: 2.0, reason: "Frequent micro-blinks" }
    ]
  },
  {
    id: "SES-2026-102",
    participantId: "P-BAL-077",
    participantAge: 13,
    participantGender: "F",
    clinicalGroup: "Control",
    status: "COMPLETED",
    videoId: "HNXxJIhVALI",
    videoTitle: "Focus & Attention Visual Stimulus",
    createdAt: new Date(Date.now() - 3600000 * 24).toISOString(),
    durationSeconds: 180,
    validGazeSeconds: 168,
    totalGazeSamples: 5400,
    interruptionCount: 9,
    longestGapSeconds: 2.1,
    sqi: {
      score: 0.89,
      rLoss: 0.07,
      cValid: 1.0,
      sStability: 0.96,
      rating: "EXCELLENT"
    },
    extractedFeatures: {
      et_dwell_mean_s: 0.62,
      et_dwell_sd_s: 0.22,
      et_dwell_cv: 0.35,
      et_dwell_max_s: 3.84,
      short_dwell_ratio: 0.18,
      et_row_sd: 1.84,
      spatial_entropy: 2.91,
      et_trans_dist_mean: 210.4,
      et_trans_dist_sd: 76.5,
      direction_entropy: 2.10,
      et_dwell_rate_change: -0.05,
      et_dwells_per_min_q1: 24.5,
      interruption_frequency_per_min: 3.0,
      mean_interruption_duration_s: 1.33
    },
    modelInference: {
      predictedClass: "Control",
      confidence: 0.87,
      probabilityADHD: 0.13,
      modelUsed: "Random Forest (Combined, Age-Adjusted)",
      shapTopContributions: [
        { feature: "et_dwell_sd_s", value: 0.22, impact: -0.31, direction: "Control" },
        { feature: "et_dwell_cv", value: 0.35, impact: -0.26, direction: "Control" },
        { feature: "et_dwell_rate_change", value: -0.05, impact: -0.18, direction: "Control" },
        { feature: "et_row_sd", value: 1.84, impact: -0.14, direction: "Control" }
      ]
    },
    interruptions: [
      { start: 85, end: 87.1, duration: 2.1, reason: "Natural blink cluster" }
    ]
  }
];

if (!fs.existsSync(SESSIONS_FILE)) {
  fs.writeFileSync(SESSIONS_FILE, JSON.stringify(initialSeedSessions, null, 2));
}

function getStoredSessions() {
  try {
    const raw = fs.readFileSync(SESSIONS_FILE, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return initialSeedSessions;
  }
}

function saveStoredSessions(sessions: any[]) {
  fs.writeFileSync(SESSIONS_FILE, JSON.stringify(sessions, null, 2));
}

const measurementAdapter = registerMeasurementEmulator(app, path.resolve(__dirname, 'public'), {
  dataDir: DATA_DIR,
  getSessions: getStoredSessions,
});
// REST APIs
app.get('/api/health', (req: Request, res: Response) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// GET all sessions
app.get('/api/sessions', (req: Request, res: Response) => {
  const sessions = getStoredSessions();
  res.json({ success: true, count: sessions.length, sessions });
});

// GET single session
app.get('/api/sessions/:id', (req: Request, res: Response) => {
  const sessions = getStoredSessions();
  const session = sessions.find((s: any) => s.id === req.params.id);
  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }
  res.json({ success: true, session });
});

// POST create or save completed session
app.post('/api/sessions', (req: Request, res: Response) => {
  const sessionData = req.body;
  if (!sessionData.id) {
    sessionData.id = `SES-${Date.now().toString(36).toUpperCase()}`;
  }
  sessionData.createdAt = sessionData.createdAt || new Date().toISOString();

  const sessions = getStoredSessions();
  const existingIdx = sessions.findIndex((s: any) => s.id === sessionData.id);

  if (existingIdx >= 0) {
    sessions[existingIdx] = { ...sessions[existingIdx], ...sessionData };
  } else {
    sessions.unshift(sessionData);
  }

  saveStoredSessions(sessions);
  res.status(201).json({ success: true, session: sessionData });
});

// DELETE session
app.delete('/api/sessions/:id', (req: Request, res: Response) => {
  const sessions = getStoredSessions();
  const filtered = sessions.filter((s: any) => s.id !== req.params.id);
  saveStoredSessions(filtered);
  measurementAdapter.deleteRecord(req.params.id);
  res.json({ success: true, message: 'Session deleted' });
});

// Export all sessions as CSV
app.get('/api/export/csv', (req: Request, res: Response) => {
  const sessions = getStoredSessions();
  if (!sessions.length) {
    return res.status(400).send("No sessions available to export");
  }

  const headers = [
    "session_id", "participant_id", "age", "gender", "clinical_group",
    "sqi_score", "r_loss", "c_valid", "s_stability", "sqi_rating",
    "et_dwell_mean_s", "et_dwell_sd_s", "et_dwell_cv", "et_dwell_max_s", "short_dwell_ratio",
    "et_row_sd", "spatial_entropy", "et_trans_dist_mean", "et_dwell_rate_change", "interruption_count",
    "ml_predicted_class", "ml_confidence", "model_used", "created_at"
  ];

  const rows = sessions.map((s: any) => [
    s.id,
    s.participantId,
    s.participantAge,
    s.participantGender,
    s.clinicalGroup || 'Unknown',
    s.sqi?.score ?? '',
    s.sqi?.rLoss ?? '',
    s.sqi?.cValid ?? '',
    s.sqi?.sStability ?? '',
    s.sqi?.rating ?? '',
    s.extractedFeatures?.et_dwell_mean_s ?? '',
    s.extractedFeatures?.et_dwell_sd_s ?? '',
    s.extractedFeatures?.et_dwell_cv ?? '',
    s.extractedFeatures?.et_dwell_max_s ?? '',
    s.extractedFeatures?.short_dwell_ratio ?? '',
    s.extractedFeatures?.et_row_sd ?? '',
    s.extractedFeatures?.spatial_entropy ?? '',
    s.extractedFeatures?.et_trans_dist_mean ?? '',
    s.extractedFeatures?.et_dwell_rate_change ?? '',
    s.interruptionCount ?? 0,
    s.modelInference?.predictedClass ?? '',
    s.modelInference?.confidence ?? '',
    s.modelInference?.modelUsed ?? '',
    s.createdAt
  ]);

  const csvContent = [headers.join(','), ...rows.map((r: any[]) => r.join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="adhd_eyetracking_sessions.csv"');
  res.send(csvContent);
});

// Research Benchmark metadata & publication constants
app.get('/api/research/benchmark', (req: Request, res: Response) => {
  res.json({
    project: "Quality Aware Multimodal Explainable AI for ADHD Related Attention Screening",
    institution: "University of Dubai - Department of Computer Engineering",
    course: "ENPR 401 Graduation Project I (2026–2027)",
    authors: ["Beamlak Addisie", "Dina Belay", "Bitanya Demissie", "Tahmina Rafat"],
    supervisor: "Dr. Abigail Copiaco",
    dataset: "BALLADEER (Figshare v2, 126 analysed children: 52 ADHD, 74 Control)",
    metrics: {
      randomForest: { roc_auc: 0.697, sensitivity: 0.755, specificity: 0.626, f1: 0.657, pr_auc: 0.580 },
      svm: { roc_auc: 0.655, sensitivity: 0.567, specificity: 0.623, f1: 0.517, pr_auc: 0.568 },
      logisticRegression: { roc_auc: 0.544, sensitivity: 0.505, specificity: 0.530, f1: 0.457, pr_auc: 0.475 }
    },
    topFeaturesSHAP: [
      { name: "et_dwell_sd_s", rank: 1, pushTowards: "ADHD", desc: "Standard deviation of gaze dwell time across visual regions" },
      { name: "et_dwell_cv", rank: 2, pushTowards: "ADHD", desc: "Coefficient of variation of gaze dwell time (inconsistent visual attention)" },
      { name: "et_dwell_rate_change", rank: 3, pushTowards: "ADHD", desc: "Drop in fixation dwell rate from first quarter to last quarter" },
      { name: "et_row_sd", rank: 4, pushTowards: "Control", desc: "Vertical exploration spread across visual stimulus" },
      { name: "et_dwell_max_s", rank: 5, pushTowards: "ADHD", desc: "Maximum single dwell duration" },
      { name: "et_trans_dist_mean", rank: 6, pushTowards: "Control", desc: "Mean Euclidean distance between consecutive fixation points" }
    ],
    degradationResistance: {
      fragmentedLossRobustness: "Random Forest maintains ROC-AUC >= 0.63 up to 60% fragmented loss; augmented training recovers to 0.68",
      blockLossRobustness: "Block loss (contiguous 2s dropouts) retains ROC-AUC 0.64 in RF"
    }
  });
});

// ==========================================
// REALEYE.IO PLUG-AND-PLAY API PROXY ENDPOINTS
// ==========================================

function getRealEyeToken(req: Request): string {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.substring(7).trim();
  }
  const customHeader = req.headers['x-auth-token'] as string;
  if (customHeader) {
    return customHeader.trim();
  }
  const queryToken = req.query.token as string;
  if (queryToken) {
    return queryToken.trim();
  }
  return (process.env.REALEYE_API_TOKEN || '').trim();
}

// 1. Verify RealEye API token & connection
app.get('/api/realeye/verify', async (req: Request, res: Response) => {
  const token = getRealEyeToken(req);
  if (!token) {
    return res.status(400).json({
      success: false,
      connected: false,
      error: 'No RealEye API Token provided. Enter your supervisor token or free trial token.',
    });
  }

  try {
    const response = await fetch('https://www.realeye.io/api/v2.6/studies', {
      headers: {
        'X-AUTH-TOKEN': token,
        'Accept': 'application/json',
      },
    });

    if (response.status === 401 || response.status === 403) {
      return res.status(401).json({
        success: false,
        connected: false,
        error: 'Invalid RealEye API token. Please check realeye.io/settings/api.',
      });
    }

    if (!response.ok) {
      return res.status(response.status).json({
        success: false,
        connected: false,
        error: `RealEye API returned HTTP ${response.status}`,
      });
    }

    const data = await response.json();
    const studies = Array.isArray(data) ? data.map((s: any) => ({
      id: s.id || s.uuid || s.studyId,
      name: s.name || s.title || 'Attention Stimulus Study',
      status: s.status || 'Active',
      participantsCount: s.participants_count || s.participantsCount || 0,
      createdAt: s.created_at || s.createdAt,
    })) : [];

    return res.json({
      success: true,
      connected: true,
      message: 'Successfully verified connection to RealEye.io Cloud API',
      studiesCount: studies.length,
      studies,
    });
  } catch (err: any) {
    return res.status(502).json({
      success: false,
      connected: false,
      error: `Could not reach RealEye.io server: ${err.message}`,
    });
  }
});

// 2. List studies under account
app.get('/api/realeye/studies', async (req: Request, res: Response) => {
  const token = getRealEyeToken(req);
  if (!token) {
    return res.status(401).json({ success: false, error: 'RealEye token required' });
  }

  try {
    const response = await fetch('https://www.realeye.io/api/v2.6/studies', {
      headers: { 'X-AUTH-TOKEN': token, 'Accept': 'application/json' },
    });
    const data = await response.json();
    const studies = Array.isArray(data) ? data.map((s: any) => ({
      id: s.id || s.uuid || s.studyId,
      name: s.name || s.title || 'Attention Stimulus Study',
      status: s.status || 'Active',
      participantsCount: s.participants_count || 0,
    })) : [];
    res.json({ success: true, studies });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 3. Download study results / export
app.get('/api/realeye/studies/:studyId/results', async (req: Request, res: Response) => {
  const token = getRealEyeToken(req);
  const { studyId } = req.params;

  try {
    const response = await fetch(`https://www.realeye.io/api/v1/studies/${encodeURIComponent(studyId)}/export`, {
      headers: { 'X-AUTH-TOKEN': token },
    });

    if (!response.ok) {
      return res.status(response.status).json({
        success: false,
        error: `RealEye Export returned HTTP ${response.status}`,
      });
    }

    const csvText = await response.text();
    res.setHeader('Content-Type', 'text/csv');
    res.send(csvText);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

async function startServer() {
  const isProduction =
    process.env.NODE_ENV === 'production' ||
    (process.env.NODE_ENV !== 'development' &&
      (Boolean(process.env.PORT && process.env.PORT !== '3000') ||
        fs.existsSync(path.resolve(__dirname, 'dist'))));

  if (!isProduction) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } catch (e) {
      console.warn('Vite dev middleware unavailable, serving dist:', e);
      const distPath = path.resolve(__dirname, 'dist');
      if (fs.existsSync(distPath)) {
        app.use(express.static(distPath));
        app.get('*', (req: Request, res: Response) => {
          res.sendFile(path.resolve(distPath, 'index.html'));
        });
      }
    }
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (req: Request, res: Response) => {
        res.sendFile(path.resolve(distPath, 'index.html'));
      });
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening at http://0.0.0.0:${port}`);
  });
}

startServer();

