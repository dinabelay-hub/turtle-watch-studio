/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { WelcomeSplash } from './components/WelcomeSplash';
import { Header, AppTab } from './components/Header';
import { ParticipantSetup, generateAnonymousPatientId } from './components/ParticipantSetup';
import { CalibrationView } from './components/CalibrationView';
import { StimulusPlayer } from './components/StimulusPlayer';
import { AttentionRobotsTask } from './components/AttentionRobotsTask';
import { AttentionSlacklineTask } from './components/AttentionSlacklineTask';
import { SessionSummaryModal } from './components/SessionSummaryModal';
import { ResearchDashboard } from './components/ResearchDashboard';
import { ColabModelStudio } from './components/ColabModelStudio';
import { RealEyeIntegration } from './components/RealEyeIntegration';
import { useWearable, WearableSummary, wearableRequest } from './services/wearable';
import { HardwareStudio } from './components/HardwareStudio';
import { AdminConsole } from './components/AdminConsole';
import { SessionDetailDrawer } from './components/SessionDetailDrawer';
import {
  WebcamEyeTracker,
  CalibrationQuality,
  EyeTrackingEngineType,
} from './services/eyeTracker';
import {
  extractFeaturesFromGaze,
  mergeBalladeerBatterySession,
  StageCaptureData,
} from './services/featureExtractor';
import { runInference } from './services/mlModel';
import { api } from './services/api';
import {
  ActiveUserProfile,
  AssessmentSession,
  AuditLogEntry,
  BehavioralTaskMetrics,
  GazePoint,
  InterruptionEvent,
  SessionStatus,
  SignalQualityIndex,
  TaskProtocol,
  UserRole,
} from './types';

const AUDIT_STORAGE_KEY = 'turtlewatch_audit_log_v1';

function loadInitialAuditLogs(): AuditLogEntry[] {
  try {
    const raw = localStorage.getItem(AUDIT_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // Ignore storage errors
  }
  return [];
}

function defaultTabForRole(role: UserRole): AppTab {
  if (role === 'admin') return 'admin';
  if (role === 'researcher') return 'dashboard';
  return 'participant';
}

export default function App() {
  // Interactive minimalist Turtle-Watch entry gate
  const [showSplash, setShowSplash] = useState<boolean>(true);
  const [activeUser, setActiveUser] = useState<ActiveUserProfile>({
    name: 'Clinician / Researcher',
    role: 'researcher',
    isGuestParticipant: false,
  });
  const userRole = activeUser.role;

  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>(() => loadInitialAuditLogs());

  // Admin Governance Policies (FR-01 / NFR-04)
  const [requirePasscode, setRequirePasscode] = useState<boolean>(false);
  const [hideParticipantScores, setHideParticipantScores] = useState<boolean>(true);

  const [activeTab, setActiveTab] = useState<AppTab>('dashboard');
  const [hardwareSubTab, setHardwareSubTab] = useState<'hardware' | 'realeye'>('hardware');
  const wearable = useWearable();
  const wearableEnabled = useRef(false);
  const assessmentIdRef = useRef('');
  const finishingRef = useRef(false);
  const [hardwareHistoryRevision, setHardwareHistoryRevision] = useState(0);
  const [assessmentStep, setAssessmentStep] = useState<'SETUP' | 'CALIBRATION' | 'STIMULUS'>(
    'SETUP'
  );
  // ENPR 401 Figure 4.3 Live Session Lifecycle State Machine
  const [sessionLifecycleState, setSessionLifecycleState] = useState<SessionStatus>('CREATED');
  const sessionStateHistoryRef = useRef<Array<{ status: SessionStatus; at: string }>>([
    { status: 'CREATED', at: new Date().toISOString() },
  ]);

  const [isDark, setIsDark] = useState<boolean>(false);
  const [engineType, setEngineType] = useState<EyeTrackingEngineType>('mediapipe3d');

  // Participant & Assessment State (including Guest Mode & Follow-Up prefill)
  const [participantInfo, setParticipantInfo] = useState({
    participantId: generateAnonymousPatientId(),
    participantAge: 12,
    participantGender: 'M' as 'M' | 'F',
    clinicalGroup: 'Unknown' as 'ADHD' | 'Control' | 'Unknown',
    taskProtocol: 'balladeer-battery' as TaskProtocol,
    videoId: 'balladeer-battery',
    videoTitle: 'Complete 2-Game Assessment (Robots + Slackline)',
    isGuestMode: false,
    notes: '',
  });
  const [prefillPatient, setPrefillPatient] = useState<{
    participantId: string;
    participantAge: number;
    participantGender: 'M' | 'F';
  } | null>(null);

  const [batteryStage, setBatteryStage] = useState<1 | 2>(1);
  const robotsStageRef = useRef<StageCaptureData | null>(null);

  const [isSimulated, setIsSimulated] = useState<boolean>(false);
  const [currentGaze, setCurrentGaze] = useState<GazePoint | null>(null);
  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);
  const [calibrationQuality, setCalibrationQuality] = useState<CalibrationQuality>({
    isCalibrated: false,
    sampleCount: 0,
    meanErrorPct: null,
  });
  const [sessions, setSessions] = useState<AssessmentSession[]>([]);
  const [selectedSessionForDetail, setSelectedSessionForDetail] =
    useState<AssessmentSession | null>(null);
  const [justCompletedSession, setJustCompletedSession] = useState<{
    session: AssessmentSession;
    isGuest: boolean;
    wearableSummary?: WearableSummary | null;
  } | null>(null);

  // References (videoElemRef stays persistently mounted so capture never drops between calibration & task)
  const trackerRef = useRef<WebcamEyeTracker | null>(null);
  const videoElemRef = useRef<HTMLVideoElement | null>(null);

  const logAudit = (
    action: string,
    detail: string,
    roleOverride?: UserRole,
    actorNameOverride?: string
  ) => {
    const entry: AuditLogEntry = {
      id: `AUD-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 999)}`,
      timestamp: new Date().toISOString(),
      role: roleOverride ?? activeUser.role,
      actorName: actorNameOverride ?? activeUser.name,
      action,
      detail,
    };
    setAuditLogs(prev => {
      const next = [entry, ...prev].slice(0, 80);
      try {
        localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore quota issues
      }
      return next;
    });
  };

  const handleClearAuditLogs = () => {
    setAuditLogs([]);
    try {
      localStorage.removeItem(AUDIT_STORAGE_KEY);
    } catch {
      // Ignore
    }
  };

  const transitionSessionState = (nextStatus: SessionStatus, resetHistory = false) => {
    setSessionLifecycleState(nextStatus);
    const point = { status: nextStatus, at: new Date().toISOString() };
    if (resetHistory) {
      sessionStateHistoryRef.current = [point];
    } else {
      sessionStateHistoryRef.current = [...sessionStateHistoryRef.current, point];
    }
  };

  useEffect(() => {
    if (isDark) document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
  }, [isDark]);

  const loadSessions = async () => {
    const list = await api.getSessions();
    setSessions(list);
  };

  useEffect(() => {
    loadSessions();
  }, []);

  const assessmentStepRef = useRef<'SETUP' | 'CALIBRATION' | 'STIMULUS'>(assessmentStep);

  useEffect(() => {
    assessmentStepRef.current = assessmentStep;
    if (assessmentStep === 'SETUP' && trackerRef.current) {
      trackerRef.current.stop();
      setMediaStream(null);
      setCurrentGaze(null);
    }
  }, [assessmentStep]);

  useEffect(() => {
    const tracker = new WebcamEyeTracker();
    trackerRef.current = tracker;

    tracker.onGaze(pt => {
      if (assessmentStepRef.current === 'CALIBRATION' || assessmentStepRef.current === 'STIMULUS') {
        setCurrentGaze(pt);
      }
    });

    return () => {
      tracker.stop();
    };
  }, []);

  useEffect(() => {
    if (trackerRef.current) {
      trackerRef.current.setSimulatedMode(isSimulated);
    }
  }, [isSimulated]);

  // Role entry from the flipped Turtle-Watch
  const handleEnterFromSplash = (profile: ActiveUserProfile) => {
    setActiveUser(profile);
    setActiveTab(defaultTabForRole(profile.role));
    setAssessmentStep('SETUP');
    transitionSessionState('CREATED', true);
    setShowSplash(false);
    logAudit(
      'ROLE_ACCESS_GRANTED',
      `Entered Turtle-Watch Studio as ${profile.name}${profile.isGuestParticipant ? ' (Guest Mode)' : ''}`,
      profile.role,
      profile.name
    );
  };

  const handleChangeRole = (nextRole: UserRole) => {
    const nextProfile: ActiveUserProfile =
      nextRole === 'participant'
        ? {
            name: 'Guest Participant',
            role: 'participant',
            isGuestParticipant: true,
          }
        : nextRole === 'admin'
          ? {
              name: 'Administrator',
              role: 'admin',
              isGuestParticipant: false,
            }
          : {
              name: 'Clinician / Researcher',
              role: 'researcher',
              isGuestParticipant: false,
            };
    void wearable.abortAssessment();
    wearableEnabled.current = false;

    setActiveUser(nextProfile);
    setActiveTab(defaultTabForRole(nextRole));
    setAssessmentStep('SETUP');
    logAudit(
      'ROLE_SWITCHED',
      `Switched workspace mode to ${nextProfile.name}`,
      nextRole,
      nextProfile.name
    );
  };

  const handleRecordFollowUp = (patient: {
    participantId: string;
    participantAge: number;
    participantGender: 'M' | 'F';
  }) => {
    setPrefillPatient(patient);
    setActiveTab('participant');
    setAssessmentStep('SETUP');
    transitionSessionState('CREATED', true);
  };

  // Handle participant intake submit -> enter full-screen 9-point calibration (PREPARING -> READY)
  const handleStartParticipantIntake = async (
    data: Omit<typeof participantInfo, 'notes'> & { isSimulated: boolean; notes?: string; useWearable: boolean }
  ) => {
    wearableEnabled.current = data.useWearable;
    assessmentIdRef.current = `SES-${crypto.randomUUID()}`;
    finishingRef.current = false;
    const { useWearable: _useWearable, ...intake } = data;
    setParticipantInfo({ ...intake, notes: data.notes ?? '' });
    setPrefillPatient(null);
    setBatteryStage(1);
    robotsStageRef.current = null;
    setIsSimulated(data.isSimulated);
    transitionSessionState('PREPARING', true);
    logAudit(
      'SESSION_INITIALIZED',
      `Prepared ${data.taskProtocol} for ${data.isGuestMode ? 'Guest (No Save)' : data.participantId} (${data.isSimulated ? 'Cursor Demo' : 'Webcam 3D Iris'})`
    );
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Fall back to fixed full-viewport mode when embedded in iframe
    }
    if (trackerRef.current) {
      trackerRef.current.resetCalibration();
      setCalibrationQuality(trackerRef.current.getCalibrationQuality());
    }
    setAssessmentStep('CALIBRATION');

    if (!data.isSimulated && videoElemRef.current && trackerRef.current) {
      await trackerRef.current.startWebcam(videoElemRef.current);
      setMediaStream(trackerRef.current.getMediaStream());
    } else if (data.isSimulated && trackerRef.current) {
      trackerRef.current.startSimulated();
      setMediaStream(null);
    }
    transitionSessionState('READY');
  };

  const handleCalibrationComplete = () => {
    transitionSessionState('RECORDING');
    setAssessmentStep('STIMULUS');
  };

  const handleCalibrationSkip = () => {
    transitionSessionState('RECORDING');
    setAssessmentStep('STIMULUS');
  };

  const handleRecordCalibrationPoint = (screenX: number, screenY: number) => {
    if (!trackerRef.current) return;
    trackerRef.current.recordCalibrationPoint(screenX, screenY);
    setCalibrationQuality(trackerRef.current.getCalibrationQuality());
  };

  const handleResetCalibration = () => {
    if (!trackerRef.current) return;
    trackerRef.current.resetCalibration();
    setCalibrationQuality(trackerRef.current.getCalibrationQuality());
  };

  const handleSimulateMouseMove = (x: number, y: number) => {
    if (trackerRef.current && isSimulated) {
      trackerRef.current.setSimulatedTarget(x, y);
    }
  };
  const beginWearableRecording = () =>
    wearable.beginAssessment(wearableEnabled.current, participantInfo.isGuestMode, assessmentIdRef.current);
  const hardwareRibbon = wearableEnabled.current
    ? wearable.captureState === 'recording' ? 'Wearable recording · simulated'
      : wearable.captureState === 'starting' ? 'Wearable starting…'
      : wearable.captureState === 'interrupted' || wearable.captureState === 'partial' ? 'Wearable interrupted'
      : wearable.captureState === 'unavailable' ? 'Wearable unavailable' : 'Wearable ready'
    : 'Wearable off';
  const completeAssessment = async (newSession: AssessmentSession) => {
    const capture = await wearable.finishAssessment();
    let summary = capture?.summary ?? null;
    if (participantInfo.isGuestMode) {
      logAudit('GUEST_SESSION_COMPLETED', 'Completed temporary guest assessment — no session or wearable data saved');
      setJustCompletedSession({ session: newSession, isGuest: true, wearableSummary: summary });
      return;
    }
    let saved: AssessmentSession;
    try {
      saved = await api.saveSession(newSession);
    } catch (e) {
      console.warn('Assessment could not be saved', e);
      if (capture) await wearableRequest('assessment/abort', { captureId: capture.captureId }).catch(() => {});
      setJustCompletedSession({ session: newSession, isGuest: false, wearableSummary: summary });
      return;
    }
    if (capture?.canCommit) {
      try {
        summary = (await wearable.commitAssessment(capture.captureId, saved.id)).summary;
      } catch (e) {
        console.warn('Wearable recording could not be saved', e);
        await wearableRequest('assessment/abort', { captureId: capture.captureId }).catch(() => {});
      }
    }
    logAudit('SESSION_COMPLETED', `Saved ${saved.id} (${saved.participantId}) · SQI ${saved.sqi.score} (${saved.sqi.rating})`);
    setJustCompletedSession({ session: saved, isGuest: false, wearableSummary: summary });
    await loadSessions();
    setHardwareHistoryRevision(v => v + 1);
  };

  // Stage 1 completion inside Full BALLADEER Battery -> transition seamlessly to Stage 2 (Slackline)
  const handleBatteryRobotsComplete = (data: StageCaptureData) => {
    robotsStageRef.current = data;
    setBatteryStage(2);
  };

  // Stage 2 completion inside Full BALLADEER Battery -> merge Robots + Slackline into one ML profile
  const handleBatterySlacklineComplete = async (slacklineData: StageCaptureData) => {
    const robotsData = robotsStageRef.current;
    if (!robotsData) {
      await handleFinishStimulusSession(slacklineData);
      return;
    }
    if (finishingRef.current) return;
    finishingRef.current = true;

    transitionSessionState('FINALIZING');
    const merged = mergeBalladeerBatterySession(robotsData, slacklineData);
    const modelInference = runInference(
      merged.extractedFeatures,
      participantInfo.participantAge,
      'Random Forest (Combined, Age-Adjusted)',
      'balladeer-battery'
    );

    transitionSessionState('COMPLETED');
    const newSession: AssessmentSession = {
      id: assessmentIdRef.current,
      participantId: participantInfo.participantId,
      participantAge: participantInfo.participantAge,
      participantGender: participantInfo.participantGender,
      clinicalGroup: participantInfo.clinicalGroup,
      status: 'COMPLETED',
      taskProtocol: 'balladeer-battery',
      videoId: 'balladeer-battery',
      videoTitle: 'Complete 2-Game Assessment (Robots + Slackline)',
      createdAt: new Date().toISOString(),
      durationSeconds: merged.durationSeconds,
      validGazeSeconds: merged.validGazeSeconds,
      totalGazeSamples: merged.gazePoints.length,
      interruptionCount: merged.interruptions.length,
      longestGapSeconds:
        merged.interruptions.length > 0
          ? Math.max(...merged.interruptions.map(i => i.duration))
          : 0,
      sqi: merged.sqi,
      extractedFeatures: merged.extractedFeatures,
      behavioralMetrics: merged.behavioralMetrics,
      modelInference,
      interruptions: merged.interruptions,
      notes: participantInfo.notes || undefined,
      createdByRole: userRole,
      createdByName: activeUser.name,
      stateHistory: [...sessionStateHistoryRef.current],
      gazePointsSummary: merged.gazePoints.slice(-150).map(p => ({
        t: p.t,
        x: Number(p.x.toFixed(3)),
        y: Number(p.y.toFixed(3)),
        valid: p.valid,
      })),
    };

    robotsStageRef.current = null;
    setBatteryStage(1);

    await completeAssessment(newSession);

    setParticipantInfo(prev => ({
      ...prev,
      participantId: generateAnonymousPatientId(),
    }));
    setAssessmentStep('SETUP');
  };

  // Finalize single-task session & run BALLADEER-aligned dual RF + XGBoost inference
  const handleFinishStimulusSession = async (data: {
    gazePoints: GazePoint[];
    interruptions: InterruptionEvent[];
    durationSeconds: number;
    validGazeSeconds: number;
    sqi: SignalQualityIndex;
    behavioralMetrics?: BehavioralTaskMetrics;
  }) => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    transitionSessionState('FINALIZING');
    const extractedFeatures = extractFeaturesFromGaze(
      data.gazePoints,
      data.interruptions,
      data.durationSeconds,
      data.behavioralMetrics,
      participantInfo.taskProtocol
    );

    const modelInference = runInference(
      extractedFeatures,
      participantInfo.participantAge,
      'Random Forest (Combined, Age-Adjusted)',
      participantInfo.taskProtocol
    );

    transitionSessionState('COMPLETED');
    const newSession: AssessmentSession = {
      id: assessmentIdRef.current,
      participantId: participantInfo.participantId,
      participantAge: participantInfo.participantAge,
      participantGender: participantInfo.participantGender,
      clinicalGroup: participantInfo.clinicalGroup,
      status: 'COMPLETED',
      taskProtocol: participantInfo.taskProtocol,
      videoId: participantInfo.videoId,
      videoTitle: participantInfo.videoTitle,
      createdAt: new Date().toISOString(),
      durationSeconds: data.durationSeconds,
      validGazeSeconds: data.validGazeSeconds,
      totalGazeSamples: data.gazePoints.length,
      interruptionCount: data.interruptions.length,
      longestGapSeconds:
        data.interruptions.length > 0
          ? Math.max(...data.interruptions.map(i => i.duration))
          : 0,
      sqi: data.sqi,
      extractedFeatures,
      behavioralMetrics: data.behavioralMetrics,
      modelInference,
      interruptions: data.interruptions,
      notes: participantInfo.notes || undefined,
      createdByRole: userRole,
      createdByName: activeUser.name,
      stateHistory: [...sessionStateHistoryRef.current],
      gazePointsSummary: data.gazePoints.slice(-150).map(p => ({
        t: p.t,
        x: Number(p.x.toFixed(3)),
        y: Number(p.y.toFixed(3)),
        valid: p.valid,
      })),
    };

    await completeAssessment(newSession);

    setParticipantInfo(prev => ({
      ...prev,
      participantId: generateAnonymousPatientId(),
    }));
    setAssessmentStep('SETUP');
  };

  const handleAbortSession = () => {
    void wearable.abortAssessment();
    wearableEnabled.current = false;
    try {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    } catch {
      // Ignore
    }
    if (trackerRef.current) {
      trackerRef.current.stop();
      setMediaStream(null);
    }
    transitionSessionState('ABORTED');
    logAudit(
      'SESSION_ABORTED',
      `Session cancelled for ${participantInfo.isGuestMode ? 'Guest' : participantInfo.participantId}`
    );
    setAssessmentStep('SETUP');
  };

  const handleEngineChange = async (engine: EyeTrackingEngineType) => {
    setEngineType(engine);
    setIsSimulated(engine === 'simulated');
    if (trackerRef.current) {
      trackerRef.current.setEngineType(engine);
      if (engine !== 'simulated' && videoElemRef.current && !trackerRef.current.getMediaStream()) {
        await trackerRef.current.startWebcam(videoElemRef.current);
        setMediaStream(trackerRef.current.getMediaStream());
      }
    }
  };

  const handleSelectTab = (tab: AppTab) => {
    if (userRole === 'participant' && tab !== 'participant') return;
    if (userRole !== 'admin' && tab === 'admin') return;
    if (tab !== 'participant' && assessmentStep !== 'SETUP' && wearableEnabled.current) handleAbortSession();
    setActiveTab(tab);
  };

  return (
    <div className="min-h-screen bg-[#F6F8F6] dark:bg-[#0A120E] text-[#14241B] dark:text-[#ECF3EE] flex flex-col font-sans transition-colors">
      {/* Minimalist Interactive Turtle-Watch Welcome Entry Screen */}
      {showSplash && (
        <WelcomeSplash
          onEnter={handleEnterFromSplash}
          isDark={isDark}
          onToggleDark={() => setIsDark(prev => !prev)}
          defaultRequirePin={requirePasscode}
        />
      )}

      {/* Persistent hidden video element for uninterrupted MediaPipe / CV frame capture */}
      <video
        ref={videoElemRef}
        playsInline
        muted
        autoPlay
        className="fixed -top-[9999px] -left-[9999px] w-px h-px opacity-0 pointer-events-none"
      />

      {/* Standardized 3-Zone Header Bar (FR-01 Role-Scoped) */}
      <Header
        activeTab={activeTab}
        setActiveTab={handleSelectTab}
        onNewSession={() => {
          void wearable.abortAssessment();
          wearableEnabled.current = false;
          setPrefillPatient(null);
          setActiveTab('participant');
          setAssessmentStep('SETUP');
          transitionSessionState('CREATED', true);
        }}
        isDark={isDark}
        setIsDark={setIsDark}
        userRole={userRole}
      />

      {/* Main Viewport Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* TAB 0: Dedicated Administrator Console (Admin Role Only) */}
        {activeTab === 'admin' && userRole === 'admin' && (
          <AdminConsole
            activeUserName={activeUser.name}
            sessions={sessions}
            auditLogs={auditLogs}
            requirePasscode={requirePasscode}
            onToggleRequirePasscode={enabled => {
              setRequirePasscode(enabled);
              logAudit(
                'POLICY_UPDATED',
                `Passcode lock on entry ${enabled ? 'ENABLED (PIN 4010)' : 'DISABLED'}`
              );
            }}
            hideParticipantScores={hideParticipantScores}
            onToggleHideParticipantScores={enabled => {
              setHideParticipantScores(enabled);
              logAudit(
                'POLICY_UPDATED',
                `Participant clinical score privacy (NFR-04) ${enabled ? 'ENFORCED' : 'RELAXED'}`
              );
            }}
            onRefreshSessions={loadSessions}
            onSelectSession={session => setSelectedSessionForDetail(session)}
            onClearAuditLogs={handleClearAuditLogs}
            onLogAction={(action, detail) => logAudit(action, detail)}
            onSwitchRole={handleChangeRole}
          />
        )}

        {/* TAB 1: Participant Assessment Flow */}
        {activeTab === 'participant' && (
          <div className="space-y-6">
            {assessmentStep === 'SETUP' && (
              <ParticipantSetup
                onStart={handleStartParticipantIntake}
                wearable={wearable}
                isSimulated={isSimulated}
                onToggleSimulated={setIsSimulated}
                activeUser={activeUser}
                onChangeRole={handleChangeRole}
                onReplayIntro={() => setShowSplash(true)}
                onNavigateTab={tab => handleSelectTab(tab)}
                sessions={sessions}
                onInspectSession={session => setSelectedSessionForDetail(session)}
                sessionLifecycleState={sessionLifecycleState}
                prefillPatient={prefillPatient}
              />
            )}

            {assessmentStep === 'CALIBRATION' && (
              <CalibrationView
                mediaStream={mediaStream}
                onComplete={handleCalibrationComplete}
                onSkip={handleCalibrationSkip}
                onCancel={handleAbortSession}
                isSimulated={isSimulated}
                onToggleSimulated={setIsSimulated}
                engineType={engineType}
                onChangeEngine={handleEngineChange}
                onRecordPoint={handleRecordCalibrationPoint}
                onResetCalibration={handleResetCalibration}
                calibrationQuality={calibrationQuality}
                currentGaze={currentGaze}
                onOpenRealEye={() => {
                  if (document.fullscreenElement) {
                    document.exitFullscreen().catch(() => {});
                  }
                  void wearable.abortAssessment();
                  wearableEnabled.current = false;
                  setAssessmentStep('SETUP');
                  if (userRole !== 'participant') {
                    setActiveTab('integrations');
                  }
                }}
                onAdjustSensitivity={factor => trackerRef.current?.setSensitivity(factor)}
              />
            )}

            {assessmentStep === 'STIMULUS' &&
              participantInfo.taskProtocol === 'balladeer-battery' &&
              batteryStage === 1 && (
                <AttentionRobotsTask
                  participantId={participantInfo.participantId}
                  participantAge={participantInfo.participantAge}
                  currentGaze={currentGaze}
                  isSimulated={isSimulated}
                  onToggleSimulated={setIsSimulated}
                  onSimulateMouseMove={handleSimulateMouseMove}
                  onRecordingStart={beginWearableRecording}
                  hardwareStatus={hardwareRibbon}
                  onFinishSession={handleBatteryRobotsComplete}
                  onAbort={handleAbortSession}
                  batteryStage={{
                    current: 1,
                    total: 2,
                    keepFullscreenOnComplete: true,
                    finishLabel: 'Continue to Stage 2: Slackline',
                  }}
                />
              )}

            {assessmentStep === 'STIMULUS' &&
              participantInfo.taskProtocol === 'balladeer-battery' &&
              batteryStage === 2 && (
                <AttentionSlacklineTask
                  participantId={participantInfo.participantId}
                  participantAge={participantInfo.participantAge}
                  currentGaze={currentGaze}
                  isSimulated={isSimulated}
                  onToggleSimulated={setIsSimulated}
                  onSimulateMouseMove={handleSimulateMouseMove}
                  onRecordingStart={beginWearableRecording}
                  hardwareStatus={hardwareRibbon}
                  onFinishSession={handleBatterySlacklineComplete}
                  onAbort={handleAbortSession}
                  batteryStage={{
                    current: 2,
                    total: 2,
                    finishLabel: 'Finish Assessment & Evaluate ML',
                  }}
                />
              )}

            {assessmentStep === 'STIMULUS' && participantInfo.taskProtocol === 'attention-robots' && (
              <AttentionRobotsTask
                participantId={participantInfo.participantId}
                participantAge={participantInfo.participantAge}
                currentGaze={currentGaze}
                isSimulated={isSimulated}
                onToggleSimulated={setIsSimulated}
                onSimulateMouseMove={handleSimulateMouseMove}
                onRecordingStart={beginWearableRecording}
                hardwareStatus={hardwareRibbon}
                onFinishSession={handleFinishStimulusSession}
                onAbort={handleAbortSession}
              />
            )}

            {assessmentStep === 'STIMULUS' &&
              participantInfo.taskProtocol === 'attention-slackline' && (
                <AttentionSlacklineTask
                  participantId={participantInfo.participantId}
                  participantAge={participantInfo.participantAge}
                  currentGaze={currentGaze}
                  isSimulated={isSimulated}
                  onToggleSimulated={setIsSimulated}
                  onSimulateMouseMove={handleSimulateMouseMove}
                  onRecordingStart={beginWearableRecording}
                  hardwareStatus={hardwareRibbon}
                  onFinishSession={handleFinishStimulusSession}
                  onAbort={handleAbortSession}
                />
              )}

            {assessmentStep === 'STIMULUS' && participantInfo.taskProtocol === 'video-testbed' && (
              <StimulusPlayer
                videoId={participantInfo.videoId}
                participantId={participantInfo.participantId}
                participantAge={participantInfo.participantAge}
                currentGaze={currentGaze}
                onFinishSession={handleFinishStimulusSession}
                onRecordingStart={beginWearableRecording}
                hardwareStatus={hardwareRibbon}
                onAbort={handleAbortSession}
                onSimulateMouseMove={handleSimulateMouseMove}
                isSimulated={isSimulated}
                onToggleSimulated={setIsSimulated}
                onOpenRealEye={() => {
                  if (document.fullscreenElement) {
                    document.exitFullscreen().catch(() => {});
                  }
                  setAssessmentStep('SETUP');
                  void wearable.abortAssessment();
                  wearableEnabled.current = false;
                  if (userRole !== 'participant') {
                    setActiveTab('integrations');
                  }
                }}
              />
            )}
          </div>
        )}

        {/* TAB 2: Clinician / Researcher Registry & Longitudinal Progress Hub */}
        {activeTab === 'dashboard' && userRole !== 'participant' && (
          <ResearchDashboard
            sessions={sessions}
            onSelectSession={session => setSelectedSessionForDetail(session)}
            onRefresh={loadSessions}
            onNewSession={() => {
              void wearable.abortAssessment();
              wearableEnabled.current = false;
              setPrefillPatient(null);
              setActiveTab('participant');
              setAssessmentStep('SETUP');
              transitionSessionState('CREATED', true);
            }}
            onRecordFollowUp={handleRecordFollowUp}
            onOpenExperimentLab={() => setActiveTab('explainability')}
            onOpenAdminConsole={() => setActiveTab('admin')}
            onSwitchRole={handleChangeRole}
            onReplayIntro={() => setShowSplash(true)}
            activeUser={activeUser}
            onLogAction={(action, detail) => logAudit(action, detail)}
          />
        )}

        {/* TAB 3: Machine Learning, Upload & What-If Experiment Lab */}
        {activeTab === 'explainability' && userRole !== 'participant' && (
          <ColabModelStudio
            sessions={sessions}
            onSessionSaved={loadSessions}
            onLogAction={(action, detail) => logAudit(action, detail)}
          />
        )}

        {activeTab === 'integrations' && userRole !== 'participant' && (
          <div className="space-y-6">
            <div className="flex gap-2 border-b border-slate-200 dark:border-slate-700" role="tablist" aria-label="Hardware integrations">
              <button type="button" role="tab" aria-selected={hardwareSubTab === 'hardware'} onClick={() => setHardwareSubTab('hardware')} className={`px-4 py-2 text-sm font-medium border-b-2 ${hardwareSubTab === 'hardware' ? 'border-cyan-600 text-cyan-700 dark:text-cyan-300' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}>Hardware Studio</button>
              <button type="button" role="tab" aria-selected={hardwareSubTab === 'realeye'} onClick={() => setHardwareSubTab('realeye')} className={`px-4 py-2 text-sm font-medium border-b-2 ${hardwareSubTab === 'realeye' ? 'border-cyan-600 text-cyan-700 dark:text-cyan-300' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}>RealEye Integration</button>
            </div>
            {hardwareSubTab === 'hardware'
              ? <HardwareStudio wearable={wearable} sessionsRefreshKey={hardwareHistoryRevision} />
              : <RealEyeIntegration onSessionRegistered={() => loadSessions()} />}
          </div>
        )}
      </main>

      {/* Inspection Drawer */}
      {selectedSessionForDetail && (
        <SessionDetailDrawer
          session={selectedSessionForDetail}
          onClose={() => setSelectedSessionForDetail(null)}
        />
      )}

      {/* Session Completion Summary Modal (NFR-04 Role-Aware + Guest Notice) */}
      {justCompletedSession && (
        <SessionSummaryModal
          session={justCompletedSession.session}
          userRole={userRole}
          hideParticipantScores={hideParticipantScores}
          isGuestSession={justCompletedSession.isGuest}
          onClose={() => setJustCompletedSession(null)}
          wearableSummary={justCompletedSession.wearableSummary}
          onGoToDashboard={() => {
            setJustCompletedSession(null);
            setActiveTab('dashboard');
          }}
          onSwitchToResearcher={() => {
            handleChangeRole('researcher');
          }}
        />
      )}

      {/* Quiet Footer */}
      <footer className="border-t border-[#DCE5DE] dark:border-[#21382B] bg-white dark:bg-[#101D16] py-6 text-sm text-[#53685B] dark:text-slate-400">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div>
            <span className="font-semibold text-[#1E3E29] dark:text-slate-200">
              Turtle-Watch Studio · Multimodal Attention Screening Platform
            </span>
            <span className="mx-2">·</span>
            <span>University of Dubai (ENPR 401)</span>
          </div>
          <div className="flex items-center gap-4">
            <span>BALLADEER Feature-Aligned Prototype</span>
            <span>·</span>
            <span>Decision Support Prototype Only</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
