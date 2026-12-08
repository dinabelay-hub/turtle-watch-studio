import React, { useState, useEffect, useMemo } from 'react';
import { ActiveUserProfile, AssessmentSession, SessionStatus, TaskProtocol, UserRole } from '../types';
import { WearableConnections } from './HardwareStudio';
import { WearableController } from '../services/wearable';
import { TurtleWatchLogo } from './TurtleWatchLogo';
import { api } from '../services/api';
import {
  Eye,
  Camera,
  RefreshCw,
  ArrowRight,
  ShieldCheck,
  Grid3X3,
  Flag,
  Video,
  Layers,
  Database,
  Brain,
  Cpu,
  Stethoscope,
  UserCheck,
  RotateCcw,
  ChevronRight,
  CheckCircle2,
  Clock,
  UserX,
  FolderCheck,
} from 'lucide-react';

interface ParticipantSetupProps {
  onStart: (data: {
    participantId: string;
    participantAge: number;
    participantGender: 'M' | 'F';
    clinicalGroup: 'ADHD' | 'Control' | 'Unknown';
    taskProtocol: TaskProtocol;
    videoId: string;
    videoTitle: string;
    isSimulated: boolean;
    isGuestMode: boolean;
    consentAcknowledged: boolean;
    notes?: string;
    useWearable: boolean;
  }) => void;
  wearable: WearableController;
  isSimulated: boolean;
  onToggleSimulated: (sim: boolean) => void;
  activeUser: ActiveUserProfile;
  researchCollectionEnabled: boolean;
  onChangeRole: (role: UserRole) => void;
  onReplayIntro: () => void;
  onNavigateTab: (tab: 'participant' | 'dashboard' | 'explainability' | 'integrations') => void;
  sessions: AssessmentSession[];
  onInspectSession: (session: AssessmentSession) => void;
  sessionLifecycleState: SessionStatus;
  prefillPatient?: {
    participantId: string;
    participantAge: number;
    participantGender: 'M' | 'F';
  } | null;
}

export function generateAnonymousPatientId(): string {
  const randomSuffix = Math.floor(1000 + Math.random() * 9000);
  return `TW-2026-${randomSuffix}`;
}

const LIFECYCLE_STEPS: Array<{ state: SessionStatus; label: string }> = [
  { state: 'CREATED', label: 'Created' },
  { state: 'PREPARING', label: 'Preparing' },
  { state: 'READY', label: 'Ready' },
  { state: 'RECORDING', label: 'Recording' },
  { state: 'FINALIZING', label: 'Finalizing' },
  { state: 'COMPLETED', label: 'Completed' },
];

export const ParticipantSetup: React.FC<ParticipantSetupProps> = ({
  onStart,
  wearable,
  isSimulated,
  onToggleSimulated,
  activeUser,
  researchCollectionEnabled,
  onChangeRole,
  onReplayIntro,
  onNavigateTab,
  sessions,
  onInspectSession,
  sessionLifecycleState,
  prefillPatient,
}) => {
  const [participantId, setParticipantId] = useState<string>(
    prefillPatient?.participantId ?? generateAnonymousPatientId()
  );
  const [participantAge, setParticipantAge] = useState<number>(
    prefillPatient?.participantAge ?? 12
  );
  const [participantGender, setParticipantGender] = useState<'M' | 'F'>(
    prefillPatient?.participantGender ?? 'M'
  );
  const [clinicalGroup, setClinicalGroup] = useState<'ADHD' | 'Control' | 'Unknown'>('Unknown');
  const [taskProtocol, setTaskProtocol] = useState<TaskProtocol>('balladeer-battery');
  const [videoId, setVideoId] = useState<string>('HNXxJIhVALI');
  const [videoTitle, setVideoTitle] = useState<string>(
    'Complete 2-Game Assessment (Robots + Slackline)'
  );
  const [notes, setNotes] = useState<string>('');
  const [isGuestMode, setIsGuestMode] = useState<boolean>(
    !researchCollectionEnabled || Boolean(activeUser.isGuestParticipant)
  );
  const [consentAcknowledged, setConsentAcknowledged] = useState(false);
  const [consentError, setConsentError] = useState('');
  const [checkingConsent, setCheckingConsent] = useState(false);

  useEffect(() => {
    const nextGuest = !researchCollectionEnabled || Boolean(activeUser.isGuestParticipant);
    setIsGuestMode(prev => (prev === nextGuest ? prev : nextGuest));
  }, [activeUser.isGuestParticipant, researchCollectionEnabled]);

  useEffect(() => {
    if (prefillPatient) {
      setParticipantId(prev =>
        prev === prefillPatient.participantId ? prev : prefillPatient.participantId
      );
      setParticipantAge(prev =>
        prev === prefillPatient.participantAge ? prev : prefillPatient.participantAge
      );
      setParticipantGender(prev =>
        prev === prefillPatient.participantGender ? prev : prefillPatient.participantGender
      );
      if (researchCollectionEnabled) setIsGuestMode(false);
    }
  }, [prefillPatient, researchCollectionEnabled]);

  const userRole = activeUser.role;
  const isParticipantMode = userRole === 'participant';
  const trackedPatientId = activeUser.participantId;

  // Unique returning patients for longitudinal follow-up selection
  const existingPatients = useMemo(() => {
    const map = new Map<
      string,
      { id: string; age: number; gender: 'M' | 'F'; count: number }
    >();
    sessions.forEach(s => {
      const existing = map.get(s.participantId);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(s.participantId, {
          id: s.participantId,
          age: s.participantAge,
          gender: s.participantGender,
          count: 1,
        });
      }
    });
    return Array.from(map.values());
  }, [sessions]);

  const handleGenerateNewId = () => {
    setParticipantId(generateAnonymousPatientId());
  };

  const handleSelectProtocol = (protocol: TaskProtocol) => {
    setTaskProtocol(protocol);
    if (protocol === 'balladeer-battery') {
      setVideoTitle('Complete 2-Game Assessment (Robots + Slackline)');
    } else if (protocol === 'attention-robots') {
      setVideoTitle('Attention Robots (BALLADEER Grid Task)');
    } else if (protocol === 'attention-slackline') {
      setVideoTitle('Attention Slackline (BALLADEER Flag CPT)');
    } else {
      setVideoTitle(
        videoId === 'EI-bIfC4rVM'
          ? 'Motion-Induced Blindness (Phase 1 Testbed)'
          : 'Dynamic Narrative Video (Phase 1 Testbed)'
      );
    }
  };

  const [hardwarePrompt, setHardwarePrompt] = useState(false);
  const startIntake = (useWearable: boolean) => {
    setHardwarePrompt(false);
    const patientId = isGuestMode
      ? `GUEST-${Math.floor(1000 + Math.random() * 9000)}`
      : trackedPatientId ?? (participantId.trim() || generateAnonymousPatientId());
    onStart({
      participantId: patientId,
      participantAge,
      participantGender,
      clinicalGroup: isParticipantMode || isGuestMode ? 'Unknown' : clinicalGroup,
      taskProtocol,
      videoId: taskProtocol === 'video-testbed' ? videoId.trim() || 'HNXxJIhVALI' : taskProtocol,
      videoTitle,
      isSimulated,
      isGuestMode,
      consentAcknowledged: !isGuestMode && consentAcknowledged,
      notes,
      useWearable,
    });
  };
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (checkingConsent) return;
    const patientId = isGuestMode
      ? `GUEST-${Math.floor(1000 + Math.random() * 9000)}`
      : trackedPatientId ?? (participantId.trim() || generateAnonymousPatientId());
    setConsentError('');
    if (!isGuestMode) {
      setCheckingConsent(true);
      try {
        await api.checkResearchConsent(patientId, participantAge);
      } catch (error) {
        setConsentError(error instanceof Error ? error.message : 'Unable to check research consent.');
        return;
      } finally {
        setCheckingConsent(false);
      }
    }
    if (wearable.virtualReady) startIntake(true);
    else setHardwarePrompt(true);
  };

  const activeLifecycleIndex = Math.max(
    0,
    LIFECYCLE_STEPS.findIndex(step => step.state === sessionLifecycleState)
  );

  const recentSessions = sessions.slice(0, 3);

  return (
    <div className="w-full max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* LEFT 8 COLUMNS: Spacious Intake & Attention Task Protocol Card */}
      <div className="lg:col-span-8 bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] overflow-hidden">
        {/* Pine Engineering Header Band */}
        <div className="px-6 sm:px-7 py-5 bg-[#1E3E29] text-white border-b border-[#152E1E] flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-white/95 flex items-center justify-center shrink-0">
              <TurtleWatchLogo className="w-9 h-9" />
            </div>
            <div>
              <div className="text-xs sm:text-sm font-mono text-[#A7F3D0]">
                {isParticipantMode
                  ? isGuestMode
                    ? 'Turtle-Watch Studio · Guest Mode (No Data Saved)'
                    : 'Turtle-Watch Studio · Tracked Participant Session'
                  : 'Turtle-Watch Studio · University of Dubai (ENPR 401)'}
              </div>
              <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight mt-0.5">
                {isParticipantMode
                  ? 'Ready to Start Your Attention Games?'
                  : 'Patient Intake & Supervised Attention Session'}
              </h1>
            </div>
          </div>

          {!isGuestMode && (
            <button
              type="button"
              onClick={handleGenerateNewId}
              className="flex items-center gap-2 px-4 py-2 text-sm font-mono bg-[#152E1E] hover:bg-[#295238] text-white rounded-xl border border-white/20 transition-colors whitespace-nowrap shrink-0"
              title="Generate fresh anonymous patient code"
            >
              <RefreshCw className="w-4 h-4 text-[#34D399]" />
              <span>New ID</span>
            </button>
          )}
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 sm:p-7 space-y-7">
          {/* Storage Privacy Mode: Guest (No Save) vs Tracked Patient Progress */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <button
              type="button"
              onClick={() => setIsGuestMode(true)}
              className={`p-4 rounded-xl border text-left transition-colors ${
                isGuestMode
                  ? 'bg-[#EDF6EB] dark:bg-[#142D1B]/75 border-[#3F7D35] dark:border-[#34D399]'
                  : 'bg-[#F6F8F6] dark:bg-[#0A120E]/60 border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-300'
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-bold text-[#14241B] dark:text-white">
                <UserX className="w-5 h-5 text-[#3F7D35] dark:text-[#34D399] shrink-0" />
                <span>Guest Mode (Do Not Save Data)</span>
              </div>
              <p className="text-xs text-[#53685B] dark:text-slate-400 mt-1">
                Runs full calibration and games without saving any record to the Registry.
              </p>
            </button>

            <button
              type="button"
              disabled={!researchCollectionEnabled || (isParticipantMode && !trackedPatientId)}
              onClick={() => setIsGuestMode(false)}
              className={`p-4 rounded-xl border text-left transition-colors ${
                !isGuestMode
                  ? 'bg-[#EDF6EB] dark:bg-[#142D1B]/75 border-[#3F7D35] dark:border-[#34D399]'
                  : 'bg-[#F6F8F6] dark:bg-[#0A120E]/60 border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-300'
              } ${!researchCollectionEnabled || (isParticipantMode && !trackedPatientId) ? 'opacity-55 cursor-not-allowed' : ''}`}
            >
              <div className="flex items-center gap-2 text-sm font-bold text-[#14241B] dark:text-white">
                <FolderCheck className="w-5 h-5 text-[#1E3E29] dark:text-[#2EB872] shrink-0" />
                <span>Tracked Patient Session (Save Progress)</span>
              </div>
              <p className="text-xs text-[#53685B] dark:text-slate-400 mt-1">
                {!researchCollectionEnabled
                  ? 'Research collection is paused pending institutional approval.'
                  : isParticipantMode && !trackedPatientId
                  ? 'Sign in or create a Participant account to save an approved assessment.'
                  : 'Saves anonymously under a Patient ID in PostgreSQL so Clinicians can monitor progress across visits.'}
              </p>
            </button>
          </div>

          {trackedPatientId && isGuestMode && (
            <p className="text-xs text-[#53685B] dark:text-slate-400">Your Patient ID <span className="font-mono">{trackedPatientId}</span></p>
          )}
          {!isGuestMode && (
            <label className="flex items-start gap-2 text-sm text-[#53685B] dark:text-slate-300">
              <input type="checkbox" required checked={consentAcknowledged}
                onChange={event => setConsentAcknowledged(event.target.checked)} />
              <span>I confirm the study team has completed the approved consent process for this assessment{participantAge < 18 ? ', including verified guardian permission and participant assent where required' : ''}.</span>
            </label>
          )}
          {consentError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{consentError}</p>}

          {/* 1. Subject Information */}
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE5DE] dark:border-[#21382B] pb-3">
              <h2 className="text-base font-bold text-[#1E3E29] dark:text-white">
                1. Participant Profile
              </h2>
              <span className="text-xs sm:text-sm text-[#53685B] dark:text-slate-400 font-mono">
                Age-Adjusted Residualization (6–18 ref)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              {!isGuestMode && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-sm font-semibold text-[#14241B] dark:text-slate-200">
                      Anonymous Patient Code
                    </label>
                    {!isParticipantMode && existingPatients.length > 0 && (
                      <select
                        value=""
                        onChange={e => {
                          const p = existingPatients.find(item => item.id === e.target.value);
                          if (p) {
                            setParticipantId(p.id);
                            setParticipantAge(p.age);
                            setParticipantGender(p.gender);
                          }
                        }}
                        className="text-xs font-mono text-[#3F7D35] dark:text-[#34D399] bg-transparent cursor-pointer focus:outline-none"
                      >
                        <option value="" disabled>
                          Returning patient ({existingPatients.length})...
                        </option>
                        {existingPatients.map(p => (
                          <option key={p.id} value={p.id}>
                            {p.id} ({p.count} {p.count === 1 ? 'visit' : 'visits'})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  <input
                    type="text"
                    required
                    value={trackedPatientId ?? participantId}
                    readOnly={Boolean(trackedPatientId)}
                    onChange={e => setParticipantId(e.target.value)}
                    placeholder="e.g. TW-2026-4821"
                    className="w-full h-11 px-4 text-sm bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl text-[#14241B] dark:text-white font-mono font-semibold focus:outline-none focus:ring-2 focus:ring-[#3F7D35]/40"
                  />
                </div>
              )}

              <div>
                <label className="block text-sm font-semibold text-[#14241B] dark:text-slate-200 mb-1.5">
                  Age:{' '}
                  <span className="font-mono font-bold text-[#3F7D35] dark:text-[#34D399] tabular-nums">
                    {participantAge} years
                  </span>
                </label>
                <div className="h-11 flex items-center px-3 bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl">
                  <input
                    type="range"
                    min="6"
                    max="25"
                    value={participantAge}
                    onChange={e => setParticipantAge(Number(e.target.value))}
                    className="w-full accent-[#3F7D35] dark:accent-[#34D399] cursor-pointer"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold text-[#14241B] dark:text-slate-200 mb-1.5">
                  Gender
                </label>
                <div className="flex gap-2.5">
                  {(['M', 'F'] as const).map(g => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setParticipantGender(g)}
                      className={`flex-1 h-11 text-sm font-medium rounded-xl border transition-colors ${
                        participantGender === g
                          ? 'bg-[#1E3E29] dark:bg-[#3F7D35] text-white border-transparent font-semibold'
                          : 'bg-[#F6F8F6] dark:bg-[#0A120E] border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-300 hover:text-[#14241B] dark:hover:text-white'
                      }`}
                    >
                      {g === 'M' ? 'Male' : 'Female'}
                    </button>
                  ))}
                </div>
              </div>

              {!isParticipantMode && !isGuestMode && (
                <div>
                  <label className="block text-sm font-semibold text-[#14241B] dark:text-slate-200 mb-1.5">
                    Clinical / Session Context
                  </label>
                  <select
                    value={clinicalGroup}
                    onChange={e =>
                      setClinicalGroup(e.target.value as 'ADHD' | 'Control' | 'Unknown')
                    }
                    className="w-full h-11 px-4 text-sm bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl text-[#14241B] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#3F7D35]/40"
                  >
                    <option value="Unknown">Initial Screening / Follow-Up Visit</option>
                    <option value="Control">Comparison / Typical Baseline</option>
                    <option value="ADHD">ADHD Attention Profile Reference</option>
                  </select>
                </div>
              )}
            </div>

            {!isParticipantMode && !isGuestMode && (
              <div>
                <label className="block text-sm font-semibold text-[#14241B] dark:text-slate-200 mb-1.5">
                  Clinician / Session Notes (Optional)
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  placeholder="e.g. Follow-up Visit #2, standard lighting, wearing glasses"
                  className="w-full px-4 py-2.5 text-sm bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl text-[#14241B] dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#3F7D35]/40"
                />
              </div>
            )}
          </div>

          {/* 2. BALLADEER-Aligned Task Protocol Selection */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE5DE] dark:border-[#21382B] pb-3">
              <h2 className="text-base font-bold text-[#1E3E29] dark:text-white">
                2. Attention Task Protocol
              </h2>
              <span className="text-xs sm:text-sm text-[#3F7D35] dark:text-[#34D399] font-mono font-medium">
                BALLADEER Feature Alignment
              </span>
            </div>

            <button
              type="button"
              onClick={() => handleSelectProtocol('balladeer-battery')}
              className={`w-full p-5 rounded-2xl border text-left transition-colors ${
                taskProtocol === 'balladeer-battery'
                  ? 'bg-[#EDF6EB] dark:bg-[#142D1B]/75 border-[#3F7D35] dark:border-[#34D399] text-[#14241B] dark:text-white'
                  : 'bg-[#F6F8F6] dark:bg-[#0A120E]/60 border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-300 hover:border-[#1E3E29]/50'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <Layers className="w-5 h-5 text-[#3F7D35] dark:text-[#34D399] shrink-0" />
                  <span className="font-bold text-base text-[#14241B] dark:text-white">
                    Complete 2-Game Assessment (Robots → Slackline)
                  </span>
                </div>
                <span className="text-xs font-mono text-[#3F7D35] dark:text-[#34D399] font-semibold">
                  Recommended · 1 Calibration, Both Games
                </span>
              </div>
              <p className="text-sm text-[#53685B] dark:text-slate-300 mt-2 leading-relaxed">
                Runs Stage 1 (Attention Robots grid gaze + clicks) seamlessly into Stage 2 (Attention Slackline Flag ROI + reaction time), merging both into one Random Forest &amp; XGBoost evaluation.
              </p>
            </button>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <button
                type="button"
                onClick={() => handleSelectProtocol('attention-robots')}
                className={`p-4 rounded-xl border text-left transition-colors flex flex-col justify-between ${
                  taskProtocol === 'attention-robots'
                    ? 'bg-[#EDF6EB] dark:bg-[#142D1B]/75 border-[#3F7D35] dark:border-[#34D399] text-[#14241B] dark:text-white'
                    : 'bg-[#F6F8F6] dark:bg-[#0A120E]/60 border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-300 hover:border-[#1E3E29]/50'
                }`}
              >
                <div>
                  <div className="flex items-center gap-2.5">
                    <Grid3X3 className="w-5 h-5 text-[#1E3E29] dark:text-[#2EB872] shrink-0" />
                    <span className="font-bold text-sm text-[#14241B] dark:text-white">
                      Robots Only
                    </span>
                  </div>
                  <div className="text-xs font-mono text-[#53685B] dark:text-slate-400 mt-1.5">
                    Grid Gaze + Clicks
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleSelectProtocol('attention-slackline')}
                className={`p-4 rounded-xl border text-left transition-colors flex flex-col justify-between ${
                  taskProtocol === 'attention-slackline'
                    ? 'bg-[#EDF6EB] dark:bg-[#142D1B]/75 border-[#3F7D35] dark:border-[#34D399] text-[#14241B] dark:text-white'
                    : 'bg-[#F6F8F6] dark:bg-[#0A120E]/60 border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-300 hover:border-[#1E3E29]/50'
                }`}
              >
                <div>
                  <div className="flex items-center gap-2.5">
                    <Flag className="w-5 h-5 text-[#1E3E29] dark:text-[#2EB872] shrink-0" />
                    <span className="font-bold text-sm text-[#14241B] dark:text-white">
                      Slackline Only
                    </span>
                  </div>
                  <div className="text-xs font-mono text-[#53685B] dark:text-slate-400 mt-1.5">
                    Flag ROI + RT CPT
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleSelectProtocol('video-testbed')}
                className={`p-4 rounded-xl border text-left transition-colors flex flex-col justify-between ${
                  taskProtocol === 'video-testbed'
                    ? 'bg-[#EDF6EB] dark:bg-[#142D1B]/75 border-[#3F7D35] dark:border-[#34D399] text-[#14241B] dark:text-white'
                    : 'bg-[#F6F8F6] dark:bg-[#0A120E]/60 border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-300 hover:border-[#1E3E29]/50'
                }`}
              >
                <div>
                  <div className="flex items-center gap-2.5">
                    <Video className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="font-bold text-sm text-[#14241B] dark:text-white">
                      Video Testbed
                    </span>
                  </div>
                  <div className="text-xs font-mono text-amber-700 dark:text-amber-400 mt-1.5">
                    Phase 1 SQI · Gaze-Only
                  </div>
                </div>
              </button>
            </div>

            {taskProtocol === 'video-testbed' && (
              <div className="p-4 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setVideoId('HNXxJIhVALI');
                      setVideoTitle('Dynamic Narrative Video (Phase 1 Testbed)');
                    }}
                    className={`p-3.5 rounded-xl border text-left text-sm transition-colors ${
                      videoId === 'HNXxJIhVALI'
                        ? 'bg-white dark:bg-[#101D16] border-[#3F7D35] font-semibold text-[#14241B] dark:text-white'
                        : 'border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-400'
                    }`}
                  >
                    <div>Despicable Me Clip (HNXxJIhVALI)</div>
                    <div className="text-xs font-normal text-[#53685B] dark:text-slate-400 mt-0.5">
                      Audio-visual narrative free viewing
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setVideoId('EI-bIfC4rVM');
                      setVideoTitle('Motion-Induced Blindness (Phase 1 Testbed)');
                    }}
                    className={`p-3.5 rounded-xl border text-left text-sm transition-colors ${
                      videoId === 'EI-bIfC4rVM'
                        ? 'bg-white dark:bg-[#101D16] border-[#3F7D35] font-semibold text-[#14241B] dark:text-white'
                        : 'border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-400'
                    }`}
                  >
                    <div>Motion-Induced Blindness (EI-bIfC4rVM)</div>
                    <div className="text-xs font-normal text-[#53685B] dark:text-slate-400 mt-0.5">
                      Central fixation stability test
                    </div>
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#53685B] dark:text-slate-400 mb-1">
                    Custom YouTube Video ID or URL
                  </label>
                  <input
                    type="text"
                    value={videoId}
                    onChange={e => {
                      let val = e.target.value;
                      if (val.includes('watch?v=')) val = val.split('watch?v=')[1].split('&')[0];
                      else if (val.includes('youtu.be/'))
                        val = val.split('youtu.be/')[1].split('?')[0];
                      setVideoId(val);
                    }}
                    className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-[#101D16] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl text-[#14241B] dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-[#3F7D35]/40"
                  />
                </div>
              </div>
            )}
          </div>

          {/* 3. Eye Tracking Mode Selection */}
          <div className="space-y-4">
            <h2 className="text-base font-bold text-[#1E3E29] dark:text-white border-b border-[#DCE5DE] dark:border-[#21382B] pb-3">
              3. Gaze Acquisition Engine
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <button
                type="button"
                onClick={() => onToggleSimulated(false)}
                className={`p-4 rounded-xl border text-left transition-colors ${
                  !isSimulated
                    ? 'bg-[#EDF6EB] dark:bg-[#142D1B]/75 border-[#3F7D35] dark:border-[#34D399] text-[#14241B] dark:text-white'
                    : 'bg-[#F6F8F6] dark:bg-[#0A120E]/60 border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-300'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Camera className="w-5 h-5 text-[#1E3E29] dark:text-[#34D399] shrink-0" />
                  <span className="font-bold text-sm">Live Webcam (MediaPipe 3D Iris)</span>
                </div>
                <p className="text-xs sm:text-sm text-[#53685B] dark:text-slate-400 mt-1.5 leading-relaxed">
                  Full-screen 9-point Ridge Regression calibration capturing ROI gaze and validity flags at 30 Hz.
                </p>
              </button>

              <button
                type="button"
                onClick={() => onToggleSimulated(true)}
                className={`p-4 rounded-xl border text-left transition-colors ${
                  isSimulated
                    ? 'bg-[#EDF6EB] dark:bg-[#142D1B]/75 border-[#3F7D35] dark:border-[#34D399] text-[#14241B] dark:text-white'
                    : 'bg-[#F6F8F6] dark:bg-[#0A120E]/60 border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-300'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Eye className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span className="font-bold text-sm">Interactive Cursor Mode (Demo)</span>
                </div>
                <p className="text-xs sm:text-sm text-[#53685B] dark:text-slate-400 mt-1.5 leading-relaxed">
                  Maps screen cursor coordinates to gaze ROI for classroom demonstrations or testing without webcam.
                </p>
              </button>
            </div>
          </div>

          <section className="space-y-3 border-t border-[#DCE5DE] dark:border-[#21382B] pt-5">
            <h3 className="text-lg font-bold text-[#1E3E29] dark:text-emerald-200 flex gap-2 items-center"><Cpu className="w-5 h-5"/>4. Turtle-Watch Hardware (optional)</h3>
            <WearableConnections wearable={wearable} compact />
            <p className="text-sm text-[#53685B] dark:text-slate-300">Connected virtual wearable records automatically when the first attention task begins. {isGuestMode ? 'Guest recordings are temporary and never saved.' : 'A completed tracked assessment saves its wearable recording.'} Synthetic readings are not used by the ML models.</p>
          </section>
          {hardwarePrompt && <div className="fixed inset-0 z-[75] bg-[#0A120E]/75 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Hardware connection check">
            <div className="max-w-2xl w-full max-h-[90vh] overflow-auto rounded-2xl bg-white dark:bg-[#101D16] p-6 space-y-4">
              <h2 className="text-xl font-bold">{wearable.virtualReady ? 'Virtual wearable ready' : 'Virtual wearable is not connected'}</h2>
              <p className="text-sm text-slate-500 dark:text-slate-300">Connect the simulator to record synthetic wearable measurements, or continue with gaze and attention tasks only. Physical Bluetooth is optional and does not provide sensor data yet.</p>
              <WearableConnections wearable={wearable} />
              <div className="flex flex-wrap gap-2 justify-end">
                <button type="button" onClick={() => setHardwarePrompt(false)} className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#42614b]">Back</button>
                <button type="button" onClick={() => startIntake(false)} className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#42614b]">Continue without hardware</button>
                <button type="button" disabled={!wearable.virtualReady} onClick={() => startIntake(true)} className="px-4 py-2 bg-[#3F7D35] text-white rounded-xl disabled:opacity-40">Continue with virtual wearable</button>
              </div>
            </div>
          </div>}
          {/* Research Prototype Notice */}
          <div className="p-4 bg-[#F6F8F6] dark:bg-[#0A120E] rounded-xl border border-[#DCE5DE] dark:border-[#21382B] text-xs sm:text-sm text-[#53685B] dark:text-slate-400 flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-[#1E3E29] dark:text-[#2EB872] shrink-0 mt-0.5" />
            <span>
              Academic decision-support prototype (ENPR 401): Trained on BALLADEER region-of-interest gaze definitions. Demonstration only; not a clinical diagnostic tool.
            </span>
          </div>

          {/* Single Focal Primary CTA */}
          <div className="pt-1">
            <button
              type="submit"
              className="w-full flex items-center justify-center gap-2.5 py-4 px-5 text-base font-bold text-white bg-[#3F7D35] hover:bg-[#295723] rounded-xl transition-colors"
            >
              <span>
                {isGuestMode
                  ? 'Start Guest Calibration (No Data Saved)'
                  : 'Start Full-Screen 9-Point Calibration'}
              </span>
              <ArrowRight className="w-5 h-5" />
            </button>
          </div>
        </form>
      </div>

      {/* RIGHT 4 COLUMNS: Quick-Access Hub, Signed-In Account & Live Session State Pipeline */}
      <aside className="lg:col-span-4 space-y-6">
        {/* Card 1: Active Account & Role Switcher */}
        <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-mono text-[#3F7D35] dark:text-[#34D399] font-semibold">
                ACCESS MODE · FR-01
              </div>
              <h3 className="text-base font-bold text-[#1E3E29] dark:text-white mt-0.5 truncate">
                Workspace Role
              </h3>
            </div>
            <button
              type="button"
              onClick={onReplayIntro}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1E3E29] dark:text-[#A7F3D0] bg-[#F6F8F6] dark:bg-[#172A20] hover:bg-[#EBF2EC] dark:hover:bg-[#1F382B] rounded-lg border border-[#DCE5DE] dark:border-[#21382B] transition-colors shrink-0"
              title="Return to interactive Turtle-Watch intro screen"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Watch Intro</span>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'researcher', label: 'Clinician', icon: <Stethoscope className="w-4 h-4" /> },
                { id: 'participant', label: 'Participant', icon: <UserCheck className="w-4 h-4" /> },
                { id: 'admin', label: 'Admin', icon: <ShieldCheck className="w-4 h-4" /> },
              ] as const
            ).map(role => {
              const active = userRole === role.id;
              return (
                <button
                  key={role.id}
                  type="button"
                  onClick={() => onChangeRole(role.id)}
                  className={`flex flex-col items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl border text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[#1E3E29] dark:bg-[#3F7D35] text-white border-transparent'
                      : 'bg-[#F6F8F6] dark:bg-[#0A120E] border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-300 hover:text-[#14241B] dark:hover:text-white'
                  }`}
                >
                  {role.icon}
                  <span>{role.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Card 2: Quick-Access Shortcuts (Clinician/Admin) OR Friendly 3-Step Guide (Participant) */}
        {isParticipantMode ? (
          <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-5 space-y-4">
            <div>
              <div className="text-xs font-mono text-[#3F7D35] dark:text-[#34D399] font-semibold">
                HOW IT WORKS
              </div>
              <h3 className="text-base font-bold text-[#1E3E29] dark:text-white mt-0.5">
                3 Simple Steps
              </h3>
            </div>
            <div className="space-y-3.5 text-sm">
              <div className="flex items-start gap-3">
                <span className="w-7 h-7 rounded-lg bg-[#EDF6EB] dark:bg-[#152E1E] text-[#1E3E29] dark:text-[#34D399] font-mono font-bold flex items-center justify-center shrink-0">
                  1
                </span>
                <div>
                  <div className="font-semibold text-[#14241B] dark:text-white">
                    Look at the 9 Dots
                  </div>
                  <p className="text-xs text-[#53685B] dark:text-slate-400 mt-0.5">
                    Click each glowing green circle while looking directly at it.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <span className="w-7 h-7 rounded-lg bg-[#EDF6EB] dark:bg-[#152E1E] text-[#1E3E29] dark:text-[#34D399] font-mono font-bold flex items-center justify-center shrink-0">
                  2
                </span>
                <div>
                  <div className="font-semibold text-[#14241B] dark:text-white">
                    Play Robots &amp; Slackline
                  </div>
                  <p className="text-xs text-[#53685B] dark:text-slate-400 mt-0.5">
                    Find matching robots row by row, then press Spacebar when the center flag matches.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <span className="w-7 h-7 rounded-lg bg-[#EDF6EB] dark:bg-[#152E1E] text-[#1E3E29] dark:text-[#34D399] font-mono font-bold flex items-center justify-center shrink-0">
                  3
                </span>
                <div>
                  <div className="font-semibold text-[#14241B] dark:text-white">
                    {isGuestMode ? 'Privacy Protected (No Save)' : 'Saved for Your Clinician'}
                  </div>
                  <p className="text-xs text-[#53685B] dark:text-slate-400 mt-0.5">
                    {isGuestMode
                      ? 'Guest Mode discards all session data immediately when you finish.'
                      : 'Saved anonymously under your Patient ID so progress can be tracked over time.'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-5 space-y-3.5">
            <div>
              <div className="text-xs font-mono text-[#3F7D35] dark:text-[#34D399] font-semibold">
                QUICK ACCESS
              </div>
              <h3 className="text-base font-bold text-[#1E3E29] dark:text-white mt-0.5">
                Jump Directly To
              </h3>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => onNavigateTab('dashboard')}
                className="w-full flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] hover:bg-[#EDF6EB] dark:hover:bg-[#152E1E] border border-[#DCE5DE] dark:border-[#21382B] text-left transition-colors group"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white dark:bg-[#101D16] border border-[#DCE5DE] dark:border-[#21382B] flex items-center justify-center text-[#1E3E29] dark:text-[#34D399] shrink-0">
                    <Database className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-[#14241B] dark:text-white">
                      Registry &amp; Patient Progress
                    </div>
                    <div className="text-xs text-[#53685B] dark:text-slate-400 tabular-nums">
                      {sessions.length} sessions · Longitudinal tracker
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-[#53685B] group-hover:text-[#1E3E29] dark:group-hover:text-[#34D399] shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => onNavigateTab('explainability')}
                className="w-full flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] hover:bg-[#EDF6EB] dark:hover:bg-[#152E1E] border border-[#DCE5DE] dark:border-[#21382B] text-left transition-colors group"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white dark:bg-[#101D16] border border-[#DCE5DE] dark:border-[#21382B] flex items-center justify-center text-[#1E3E29] dark:text-[#34D399] shrink-0">
                    <Brain className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-[#14241B] dark:text-white">
                      Upload &amp; What-If ML Lab
                    </div>
                    <div className="text-xs text-[#53685B] dark:text-slate-400">
                      CSV/JSON upload · Live RF &amp; XGBoost SHAP
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-[#53685B] group-hover:text-[#1E3E29] dark:group-hover:text-[#34D399] shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => onNavigateTab('integrations')}
                className="w-full flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] hover:bg-[#EDF6EB] dark:hover:bg-[#152E1E] border border-[#DCE5DE] dark:border-[#21382B] text-left transition-colors group"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white dark:bg-[#101D16] border border-[#DCE5DE] dark:border-[#21382B] flex items-center justify-center text-[#1E3E29] dark:text-[#34D399] shrink-0">
                    <Cpu className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-[#14241B] dark:text-white">
                      Turtle-Watch Hardware
                    </div>
                    <div className="text-xs text-[#53685B] dark:text-slate-400">
                      IMU 50 Hz · PPG 100 Hz · RealEye
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-[#53685B] group-hover:text-[#1E3E29] dark:group-hover:text-[#34D399] shrink-0" />
              </button>
            </div>
          </div>
        )}

        {/* Card 3: Live Session Lifecycle State Machine (ENPR 401 Figure 4.3) */}
        <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-mono text-[#3F7D35] dark:text-[#34D399] font-semibold">
                SESSION STATE · FIG. 4.3
              </div>
              <h3 className="text-base font-bold text-[#1E3E29] dark:text-white mt-0.5">
                Lifecycle Tracker
              </h3>
            </div>
            <span className="text-xs font-mono font-bold text-[#1E3E29] dark:text-[#A7F3D0] bg-[#EDF6EB] dark:bg-[#152E1E] px-2.5 py-1 rounded-md border border-[#DCE5DE] dark:border-[#21382B]">
              {sessionLifecycleState}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {LIFECYCLE_STEPS.map((step, idx) => {
              const isCurrent = step.state === sessionLifecycleState;
              const isPast = idx < activeLifecycleIndex;
              return (
                <div
                  key={step.state}
                  className={`px-2.5 py-2 rounded-lg border text-center text-xs font-mono transition-colors ${
                    isCurrent
                      ? 'bg-[#1E3E29] dark:bg-[#3F7D35] text-white border-transparent font-bold'
                      : isPast
                        ? 'bg-[#EDF6EB] dark:bg-[#152E1E] text-[#3F7D35] dark:text-[#34D399] border-[#DCE5DE] dark:border-[#21382B]'
                        : 'bg-[#F6F8F6] dark:bg-[#0A120E] text-[#53685B] dark:text-slate-400 border-[#DCE5DE] dark:border-[#21382B]'
                  }`}
                >
                  {step.label}
                </div>
              );
            })}
          </div>

          {!isParticipantMode && recentSessions.length > 0 && (
            <div className="pt-3 border-t border-[#DCE5DE] dark:border-[#21382B] space-y-2.5">
              <div className="flex items-center justify-between text-xs font-semibold text-[#53685B] dark:text-slate-400">
                <span className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  Recent Recorded Sessions
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateTab('dashboard')}
                  className="text-[#3F7D35] dark:text-[#34D399] hover:underline font-medium"
                >
                  View all
                </button>
              </div>
              <div className="space-y-2">
                {recentSessions.map(s => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onInspectSession(s)}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] hover:bg-[#EDF6EB] dark:hover:bg-[#152E1E] border border-[#DCE5DE] dark:border-[#21382B] text-left transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-mono font-bold text-[#14241B] dark:text-white truncate">
                        {s.participantId}
                      </div>
                      <div className="text-[11px] text-[#53685B] dark:text-slate-400 font-mono tabular-nums">
                        SQI {s.sqi.score} · {s.sqi.rating}
                      </div>
                    </div>
                    <CheckCircle2 className="w-4 h-4 text-[#3F7D35] dark:text-[#34D399] shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
