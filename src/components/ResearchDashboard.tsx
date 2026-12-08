import React, { useMemo, useState } from 'react';
import { ActiveUserProfile, AssessmentSession, UserRole } from '../types';
import { api } from '../services/api';
import {
  buildPredictionFromServiceResponse,
  fetchDemoRecordings,
  predictAndExplainModel,
} from '../services/mlModel';
import {
  Search,
  Eye,
  Trash2,
  FileSpreadsheet,
  Lock,
  FlaskConical,
  ShieldCheck,
  Stethoscope,
  RotateCcw,
  TrendingUp,
  Plus,
  Calendar,
  Cpu,
  Loader2,
} from 'lucide-react';

interface ResearchDashboardProps {
  sessions: AssessmentSession[];
  onSelectSession: (session: AssessmentSession) => void;
  onRefresh: () => void;
  onNewSession: () => void;
  onRecordFollowUp: (patient: {
    participantId: string;
    participantAge: number;
    participantGender: 'M' | 'F';
  }) => void;
  onOpenExperimentLab: () => void;
  onOpenAdminConsole: () => void;
  onSwitchRole: (role: UserRole) => void;
  onReplayIntro: () => void;
  activeUser: ActiveUserProfile;
  onLogAction: (action: string, detail: string) => void;
}

export const ResearchDashboard: React.FC<ResearchDashboardProps> = ({
  sessions,
  onSelectSession,
  onRefresh,
  onNewSession,
  onRecordFollowUp,
  onOpenExperimentLab,
  onOpenAdminConsole,
  onSwitchRole,
  onReplayIntro,
  activeUser,
  onLogAction,
}) => {
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [filterRating, setFilterRating] = useState<string>('ALL');
  const [selectedPatientId, setSelectedPatientId] = useState<string>('');
  const [isRunningRefDemo, setIsRunningRefDemo] = useState<boolean>(false);
  const [refDemoError, setRefDemoError] = useState<string | null>(null);

  const userRole = activeUser.role;

  const handleRunAuthorizedReferenceDemo = async () => {
    setIsRunningRefDemo(true);
    setRefDemoError(null);
    try {
      const demos = await fetchDemoRecordings();
      const profile =
        demos.authorized_reference_profiles.find(p => p.age === 12) ||
        demos.authorized_reference_profiles[0];
      if (!profile) {
        throw new Error('No authorized reference profile returned by ML service.');
      }
      const record: Record<string, number> = { age: profile.age, ...profile.features };
      const [rfResp, xgbResp] = await Promise.all([
        predictAndExplainModel('rf_combined', [record], { topK: 10, includeTransformed: true }),
        predictAndExplainModel('xgb_behaviour', [record], { topK: 6, includeTransformed: false }),
      ]);
      const prediction = buildPredictionFromServiceResponse(rfResp, xgbResp, 'balladeer-battery');
      const demoSession: AssessmentSession = {
        id: `DEMO-REF-${profile.age}Y`,
        participantId: profile.id.toUpperCase(),
        participantAge: profile.age,
        participantGender: 'M',
        clinicalGroup: 'Unknown',
        status: 'COMPLETED',
        taskProtocol: 'balladeer-battery',
        evidenceCategory: 'deployed_model_prediction',
        videoId: 'authorized-reference-demo',
        videoTitle: `${profile.title} (Privacy-Safe Cohort Median)`,
        createdAt: new Date().toISOString(),
        durationSeconds: 279,
        validGazeSeconds: 251,
        totalGazeSamples: 15060,
        interruptionCount: Math.round((profile.features.int_gaps_per_min ?? 3) * 4.65),
        longestGapSeconds: Number((profile.features.int_gap_max_s ?? 1.2).toFixed(2)),
        sqi: {
          score: 0.92,
          rLoss: 0.1,
          cValid: 1.0,
          sStability: 0.98,
          rating: 'EXCELLENT',
          fragmentationRatePerMin: Number((profile.features.int_gaps_per_min ?? 2.5).toFixed(1)),
          fragmentationRisk: 'LOW',
        },
        extractedFeatures: {
          et_dwell_mean_s: Number((profile.features.et_dwell_mean_s ?? 0.35).toFixed(3)),
          et_dwell_sd_s: Number((profile.features.et_dwell_sd_s ?? 0.25).toFixed(3)),
          et_dwell_cv: Number((profile.features.et_dwell_cv ?? 0.7).toFixed(3)),
          et_dwell_max_s: Number((profile.features.et_dwell_max_s ?? 1.5).toFixed(3)),
          short_dwell_ratio: Number((profile.features.et_short_dwell_ratio ?? 0.25).toFixed(3)),
          et_row_sd: Number((profile.features.et_row_sd ?? 2.5).toFixed(3)),
          spatial_entropy: Number((profile.features.et_spatial_entropy ?? 3.1).toFixed(3)),
          et_trans_dist_mean: Number((profile.features.et_trans_dist_mean ?? 4.5).toFixed(3)),
          et_trans_dist_sd: Number((profile.features.et_trans_dist_sd ?? 2.1).toFixed(3)),
          direction_entropy: Number((profile.features.et_direction_entropy ?? 2.4).toFixed(3)),
          et_dwell_rate_change: Number((profile.features.et_dwell_rate_change ?? 0).toFixed(3)),
          et_dwells_per_min_q1: Number((profile.features.et_dwells_per_min_q1 ?? 36).toFixed(1)),
          interruption_frequency_per_min: Number((profile.features.int_gaps_per_min ?? 2.5).toFixed(2)),
          mean_interruption_duration_s: Number((profile.features.int_gap_mean_s ?? 0.6).toFixed(2)),
          total_gap_time_s: Number((profile.features.int_total_gap_s ?? 8).toFixed(1)),
          longest_gap_s: Number((profile.features.int_gap_max_s ?? 1.2).toFixed(2)),
        },
        authoritativeFeatures: profile.features,
        modelInference: prediction,
        interruptions: [],
        notes: profile.description,
      };
      onLogAction('AUTHORIZED_REF_DEMO_RUN', `Evaluated ${profile.id} via rf_combined + xgb_behaviour`);
      onSelectSession(demoSession);
    } catch (err: any) {
      setRefDemoError(err?.message || 'Unable to run Authorized Reference Demo while ML service is offline.');
    } finally {
      setIsRunningRefDemo(false);
    }
  };

  // Group sessions by Patient ID for longitudinal progress monitoring
  const patientGroups = useMemo(() => {
    const map = new Map<string, AssessmentSession[]>();
    sessions.forEach(s => {
      const list = map.get(s.participantId) ?? [];
      list.push(s);
      map.set(s.participantId, list);
    });
    const groups = Array.from(map.entries()).map(([patientId, list]) => {
      const chronological = [...list].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
      return { patientId, visits: chronological };
    });
    groups.sort((a, b) => b.visits.length - a.visits.length);
    return groups;
  }, [sessions]);

  const activePatientGroup = useMemo(() => {
    if (patientGroups.length === 0) return null;
    return (
      patientGroups.find(g => g.patientId === selectedPatientId) ?? patientGroups[0]
    );
  }, [patientGroups, selectedPatientId]);

  const filteredSessions = sessions.filter(s => {
    const matchesSearch =
      s.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
      s.participantId.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesRating = filterRating === 'ALL' || s.sqi.rating === filterRating;
    return matchesSearch && matchesRating;
  });

  const totalCount = sessions.length;
  const meanSQI =
    totalCount > 0
      ? (sessions.reduce((acc, s) => acc + s.sqi.score, 0) / totalCount).toFixed(2)
      : '0.00';
  const adhdCount = sessions.filter(s => s.modelInference?.predictedClass === 'ADHD').length;
  const avgInterruptions =
    totalCount > 0
      ? (sessions.reduce((acc, s) => acc + s.interruptionCount, 0) / totalCount).toFixed(1)
      : '0.0';

  const handleDelete = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (userRole !== 'admin') return;
    if (window.confirm(`Delete research session ${id}?`)) {
      await api.deleteSession(id);
      onLogAction('SESSION_DELETED', `Administrator deleted record ${id} from registry`);
      onRefresh();
    }
  };

  return (
    <div className="w-full max-w-7xl mx-auto space-y-6">
      {/* Personalized Clinician / Researcher & Admin Greeting Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#EDF6EB] dark:bg-[#13261A] px-5 py-3.5 rounded-2xl border border-[#C8DEC5] dark:border-[#21382B]">
        <div className="flex items-center gap-3">
          {userRole === 'admin' ? (
            <ShieldCheck className="w-5 h-5 text-[#1E3E29] dark:text-[#34D399] shrink-0" />
          ) : (
            <Stethoscope className="w-5 h-5 text-[#3F7D35] dark:text-[#34D399] shrink-0" />
          )}
          <div className="text-sm">
            <span className="font-bold text-[#1E3E29] dark:text-white">
              {userRole === 'admin' ? 'Administrator Mode' : 'Clinician / Researcher Mode'}
            </span>
            <span className="hidden sm:inline mx-2 text-[#53685B] dark:text-slate-500">·</span>
            <span className="hidden sm:inline text-[#53685B] dark:text-slate-300">
              {userRole === 'admin'
                ? 'Governance & record deletion enabled.'
                : 'Clinical decision support & longitudinal progress monitoring active.'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {userRole === 'admin' ? (
            <button
              type="button"
              onClick={onOpenAdminConsole}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-[#1E3E29] hover:bg-[#152E1E] dark:bg-[#3F7D35] rounded-lg transition-colors"
            >
              Admin Console
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onSwitchRole('admin')}
              className="px-3 py-1.5 text-xs font-semibold text-[#1E3E29] dark:text-[#A7F3D0] bg-white dark:bg-[#101D16] hover:bg-[#F6F8F6] border border-[#C8DEC5] dark:border-[#21382B] rounded-lg transition-colors"
            >
              Switch to Admin
            </button>
          )}
          <button
            type="button"
            onClick={() => onSwitchRole('participant')}
            className="px-3 py-1.5 text-xs font-semibold text-[#1E3E29] dark:text-[#A7F3D0] bg-white dark:bg-[#101D16] hover:bg-[#F6F8F6] border border-[#C8DEC5] dark:border-[#21382B] rounded-lg transition-colors"
          >
            Participant Mode
          </button>
          <button
            type="button"
            onClick={onReplayIntro}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#53685B] dark:text-slate-300 bg-white dark:bg-[#101D16] hover:text-[#1E3E29] border border-[#C8DEC5] dark:border-[#21382B] rounded-lg transition-colors"
            title="Return to Turtle-Watch intro"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Watch Intro</span>
          </button>
        </div>
      </div>

      {/* Blueprint Section Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white dark:bg-[#101D16] p-6 rounded-2xl border border-[#DCE5DE] dark:border-[#21382B]">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#1E3E29] dark:text-white">
            Clinician &amp; Researcher Registry · Decision Support Hub
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-sm text-[#53685B] dark:text-slate-400 mt-1">
            <span>University of Dubai · ENPR 401</span>
            <span aria-hidden="true">·</span>
            <span>Longitudinal Patient Monitoring</span>
            <span aria-hidden="true">·</span>
            <span>Dual RF + XGBoost SHAP</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenExperimentLab}
            className="flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#1E3E29] dark:text-[#A7F3D0] bg-[#EDF6EB] dark:bg-[#152E1E] hover:bg-[#DCEFD9] dark:hover:bg-[#1D3E29] rounded-xl transition-colors border border-[#C8DEC5] dark:border-[#21382B] whitespace-nowrap"
          >
            <FlaskConical className="w-4 h-4 text-[#3F7D35] dark:text-[#34D399]" />
            <span>Upload &amp; What-If Lab</span>
          </button>

          <a
            href={api.getExportCsvUrl()}
            download="turtlewatch_screening_sessions.csv"
            onClick={() => onLogAction('CSV_EXPORTED', `Exported ${totalCount} sessions to CSV`)}
            className="flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#1E3E29] dark:text-slate-200 bg-[#F6F8F6] dark:bg-[#0A120E] hover:bg-[#EBF2EC] dark:hover:bg-[#172A20] rounded-xl transition-colors border border-[#DCE5DE] dark:border-[#21382B] whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#3F7D35] dark:text-[#34D399]" />
            <span>Export CSV</span>
          </a>

          <button
            type="button"
            onClick={onNewSession}
            className="flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#3F7D35] hover:bg-[#295723] rounded-xl transition-colors whitespace-nowrap"
          >
            <span>Record New Patient</span>
          </button>
        </div>
      </div>

      {/* Cohort KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#101D16] p-5 rounded-2xl border border-[#DCE5DE] dark:border-[#21382B]">
          <span className="text-xs font-medium text-[#53685B] dark:text-slate-400">
            Tracked Patients / Sessions
          </span>
          <div className="text-3xl font-mono font-bold text-[#1E3E29] dark:text-white mt-1 tabular-nums">
            {patientGroups.length}{' '}
            <span className="text-base font-normal text-[#53685B] dark:text-slate-400">
              / {totalCount}
            </span>
          </div>
          <div className="text-xs text-[#53685B] dark:text-slate-400 mt-0.5">
            Unique IDs &amp; total visits
          </div>
        </div>

        <div className="bg-white dark:bg-[#101D16] p-5 rounded-2xl border border-[#DCE5DE] dark:border-[#21382B]">
          <span className="text-xs font-medium text-[#53685B] dark:text-slate-400">
            Mean Signal Quality (SQI)
          </span>
          <div className="text-3xl font-mono font-bold text-[#3F7D35] dark:text-[#34D399] mt-1 tabular-nums">
            {meanSQI}
          </div>
          <div className="text-xs text-[#53685B] dark:text-slate-400 mt-0.5">
            BALLADEER benchmark mean: 0.58
          </div>
        </div>

        <div className="bg-white dark:bg-[#101D16] p-5 rounded-2xl border border-[#DCE5DE] dark:border-[#21382B]">
          <span className="text-xs font-medium text-[#53685B] dark:text-slate-400">
            ADHD-Pattern Screens
          </span>
          <div className="text-3xl font-mono font-bold text-amber-600 dark:text-amber-400 mt-1 tabular-nums">
            {adhdCount}{' '}
            <span className="text-sm text-[#53685B] dark:text-slate-400 font-normal">
              / {totalCount}
            </span>
          </div>
          <div className="text-xs text-[#53685B] dark:text-slate-400 mt-0.5">
            RF posterior &gt; 0.41 cutoff
          </div>
        </div>

        <div className="bg-white dark:bg-[#101D16] p-5 rounded-2xl border border-[#DCE5DE] dark:border-[#21382B]">
          <span className="text-xs font-medium text-[#53685B] dark:text-slate-400">
            Avg. Tracking Interruptions
          </span>
          <div className="text-3xl font-mono font-bold text-[#1E3E29] dark:text-[#2EB872] mt-1 tabular-nums">
            {avgInterruptions}
          </div>
          <div className="text-xs text-[#53685B] dark:text-slate-400 mt-0.5">
            Gaze gaps &gt; 0.10s per session
          </div>
        </div>
      </div>

      {/* LONGITUDINAL PATIENT PROGRESS MONITOR (Clinician Decision Support) */}
      {activePatientGroup && (
        <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-6 space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#DCE5DE] dark:border-[#21382B] pb-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#EDF6EB] dark:bg-[#152E1E] text-[#3F7D35] dark:text-[#34D399] flex items-center justify-center shrink-0">
                <TrendingUp className="w-5 h-5" />
              </div>
              <div>
                <div className="text-xs font-mono font-semibold text-[#3F7D35] dark:text-[#34D399]">
                  CLINICAL DECISION SUPPORT · LONGITUDINAL PROGRESS MONITOR
                </div>
                <h2 className="text-lg font-bold text-[#1E3E29] dark:text-white mt-0.5">
                  Patient Progress Across Visits ({activePatientGroup.patientId})
                </h2>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={activePatientGroup.patientId}
                onChange={e => setSelectedPatientId(e.target.value)}
                className="px-3.5 py-2 text-sm font-mono bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl text-[#14241B] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#3F7D35]/40"
              >
                {patientGroups.map(g => (
                  <option key={g.patientId} value={g.patientId}>
                    {g.patientId} ({g.visits.length}{' '}
                    {g.visits.length === 1 ? 'visit' : 'visits'})
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => {
                  const latest = activePatientGroup.visits[activePatientGroup.visits.length - 1];
                  onRecordFollowUp({
                    participantId: latest.participantId,
                    participantAge: latest.participantAge,
                    participantGender: latest.participantGender,
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1E3E29] hover:bg-[#152E1E] dark:bg-[#3F7D35] dark:hover:bg-[#5A9E47] rounded-xl transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Record Follow-Up Visit</span>
              </button>
            </div>
          </div>

          {/* Visit-by-Visit Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {activePatientGroup.visits.map((visit, idx) => {
              const probPct = visit.modelInference
                ? Math.round(visit.modelInference.probabilityADHD * 100)
                : null;
              const prevVisit = idx > 0 ? activePatientGroup.visits[idx - 1] : null;
              const prevProbPct = prevVisit?.modelInference
                ? Math.round(prevVisit.modelInference.probabilityADHD * 100)
                : null;
              const deltaProb =
                probPct !== null && prevProbPct !== null ? probPct - prevProbPct : null;

              return (
                <button
                  key={visit.id}
                  type="button"
                  onClick={() => onSelectSession(visit)}
                  className="p-4 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] hover:bg-[#EDF6EB] dark:hover:bg-[#152E1E] border border-[#DCE5DE] dark:border-[#21382B] text-left transition-colors space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono font-bold text-[#1E3E29] dark:text-[#A7F3D0]">
                      Visit #{idx + 1} · {visit.id}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#53685B] dark:text-slate-400">
                      <Calendar className="w-3 h-3" />
                      {new Date(visit.createdAt).toLocaleDateString()}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                    <div>
                      <div className="text-[11px] text-[#53685B] dark:text-slate-400">ML Score</div>
                      <div
                        className={`text-base font-bold mt-0.5 ${
                          probPct === null
                            ? 'text-[#53685B] dark:text-slate-400'
                            : visit.modelInference?.predictedClass === 'ADHD'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-[#3F7D35] dark:text-[#34D399]'
                        }`}
                      >
                        {probPct !== null ? `${probPct}%` : 'N/A'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[#53685B] dark:text-slate-400">SQI</div>
                      <div className="text-base font-bold text-[#14241B] dark:text-white mt-0.5">
                        {visit.sqi.score}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[#53685B] dark:text-slate-400">Dwell CV</div>
                      <div className="text-base font-bold text-[#14241B] dark:text-white mt-0.5">
                        {visit.extractedFeatures.et_dwell_cv}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs pt-2 border-t border-[#DCE5DE] dark:border-[#21382B]">
                    <span className="text-[#53685B] dark:text-slate-400 truncate">
                      {visit.behavioralMetrics?.accuracyPct !== undefined
                        ? `Accuracy ${visit.behavioralMetrics.accuracyPct}%`
                        : `${visit.interruptionCount} gaze gaps`}
                    </span>
                    {deltaProb !== null ? (
                      <span
                        className={`font-mono font-semibold ${
                          deltaProb <= 0
                            ? 'text-[#3F7D35] dark:text-[#34D399]'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {deltaProb > 0 ? `+${deltaProb}%` : `${deltaProb}%`} vs Visit #{idx}
                      </span>
                    ) : (
                      <span className="font-mono text-[#53685B] dark:text-slate-400">Baseline</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="bg-white dark:bg-[#101D16] p-4 rounded-xl border border-[#DCE5DE] dark:border-[#21382B] flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#53685B] dark:text-slate-400" />
          <input
            type="text"
            placeholder="Search patient or session ID..."
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 text-sm bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl text-[#14241B] dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#3F7D35]/40"
          />
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <span className="text-xs font-medium text-[#53685B] dark:text-slate-400">SQI Filter:</span>
          <div className="flex items-center gap-1 p-1 bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl text-xs">
            {['ALL', 'EXCELLENT', 'ADEQUATE', 'DEGRADED'].map(rating => (
              <button
                key={rating}
                type="button"
                onClick={() => setFilterRating(rating)}
                className={`px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap ${
                  filterRating === rating
                    ? 'bg-[#1E3E29] dark:bg-[#3F7D35] font-semibold text-white'
                    : 'text-[#53685B] dark:text-slate-400 hover:text-[#14241B] dark:hover:text-white'
                }`}
              >
                {rating}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Sessions Data Table */}
      <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#1E3E29] text-white font-mono text-xs">
              <tr>
                <th className="px-5 py-4 font-semibold">Session / Patient ID</th>
                <th className="px-4 py-4 font-semibold">Demographics</th>
                <th className="px-4 py-4 font-semibold">SQI Score</th>
                <th className="px-4 py-4 font-semibold">Valid Duration</th>
                <th className="px-4 py-4 font-semibold">Dwell SD (et_dwell_sd)</th>
                <th className="px-4 py-4 font-semibold">Tracking Gaps</th>
                <th className="px-4 py-4 font-semibold">ML Outcome</th>
                <th className="px-5 py-4 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5DE]/70 dark:divide-[#21382B]">
              {filteredSessions.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-10 text-center text-[#53685B] dark:text-slate-400">
                    No sessions match the current search or quality filter.
                  </td>
                </tr>
              ) : (
                filteredSessions.map(session => (
                  <tr
                    key={session.id}
                    onClick={() => onSelectSession(session)}
                    className="hover:bg-[#F6F8F6] dark:hover:bg-[#172A20]/60 cursor-pointer transition-colors"
                  >
                    <td className="px-5 py-4">
                      <div className="font-mono font-bold text-[#14241B] dark:text-white">
                        {session.id}
                      </div>
                      <div className="text-xs text-[#53685B] dark:text-slate-400 font-mono mt-0.5">
                        {session.participantId}
                      </div>
                    </td>

                    <td className="px-4 py-4 text-[#14241B] dark:text-slate-200 tabular-nums">
                      <div>Age {session.participantAge}</div>
                      <div className="text-[#53685B] dark:text-slate-400 text-xs">
                        {session.participantGender}
                      </div>
                    </td>

                    <td className="px-4 py-4">
                      <div className="font-mono font-bold text-[#14241B] dark:text-white tabular-nums">
                        {session.sqi.score}
                      </div>
                      <div
                        className={`text-xs font-mono font-medium mt-0.5 ${
                          session.sqi.rating === 'EXCELLENT'
                            ? 'text-[#3F7D35] dark:text-[#34D399]'
                            : session.sqi.rating === 'ADEQUATE'
                              ? 'text-[#1E3E29] dark:text-[#2EB872]'
                              : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {session.sqi.rating}
                      </div>
                    </td>

                    <td className="px-4 py-4 font-mono tabular-nums text-[#14241B] dark:text-slate-200">
                      {session.validGazeSeconds.toFixed(1)}s / {session.durationSeconds}s
                    </td>

                    <td className="px-4 py-4 font-mono tabular-nums text-[#14241B] dark:text-slate-200">
                      {session.extractedFeatures.et_dwell_sd_s.toFixed(2)}s
                      <span className="text-[#53685B] dark:text-slate-400 text-xs ml-1">
                        (cv {session.extractedFeatures.et_dwell_cv})
                      </span>
                    </td>

                    <td className="px-4 py-4 font-mono tabular-nums text-[#14241B] dark:text-slate-200">
                      {session.interruptionCount} gaps
                      <span className="text-[#53685B] dark:text-slate-400 text-xs ml-1">
                        (max {session.longestGapSeconds.toFixed(1)}s)
                      </span>
                    </td>

                    <td className="px-4 py-4 font-mono tabular-nums">
                      {session.modelInference ? (
                        <div>
                          <div
                            className={
                              session.modelInference.predictedClass === 'ADHD'
                                ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                : 'text-[#3F7D35] dark:text-[#34D399] font-semibold'
                            }
                          >
                            {session.modelInference.predictedClass === 'ADHD'
                              ? 'ADHD-Related'
                              : 'Typical'}
                          </div>
                          <div className="text-xs text-[#53685B] dark:text-slate-400">
                            {Math.round(session.modelInference.confidence * 100)}% conf ·{' '}
                            {session.evidenceCategory === 'unvalidated_live_webcam'
                              ? 'webcam (unval.)'
                              : 'deployed model'}
                          </div>
                        </div>
                      ) : session.compatibilityReport && !session.compatibilityReport.compatible ? (
                        <div>
                          <div className="text-amber-700 dark:text-amber-400 font-semibold">
                            Blocked (Incompat.)
                          </div>
                          <div className="text-xs text-[#53685B] dark:text-slate-400">
                            {session.compatibilityReport.present_feature_count}/
                            {session.compatibilityReport.required_feature_count} features
                          </div>
                        </div>
                      ) : session.inferenceError ? (
                        <div>
                          <div className="text-amber-600 dark:text-amber-400 font-semibold">
                            ML Unavailable
                          </div>
                          <div className="text-xs text-[#53685B] dark:text-slate-400">
                            not fabricated
                          </div>
                        </div>
                      ) : (
                        <span className="text-[#53685B] dark:text-slate-400">Unclassified</span>
                      )}
                    </td>

                    <td className="px-5 py-4 text-right">
                      <div
                        className="flex items-center justify-end gap-2"
                        onClick={e => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectSession(session)}
                          className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#1E3E29] dark:text-[#A7F3D0] bg-[#F6F8F6] dark:bg-[#172A20] hover:bg-[#EBF2EC] dark:hover:bg-[#1F382B] rounded-lg border border-[#DCE5DE] dark:border-[#21382B] transition-colors whitespace-nowrap"
                          title="Open Heatmap & Scanpath Replay"
                        >
                          <Eye className="w-4 h-4" />
                          <span>Inspect Gaze</span>
                        </button>

                        {userRole === 'admin' ? (
                          <button
                            type="button"
                            onClick={e => handleDelete(session.id, e)}
                            title="Delete Session (Administrator Only)"
                            className="p-2 text-[#53685B] hover:text-rose-600 dark:hover:text-rose-400 rounded-lg hover:bg-[#F6F8F6] dark:hover:bg-[#172A20] transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        ) : (
                          <span
                            title="Permanent deletion is restricted to Administrator role (FR-01)"
                            className="p-2 text-slate-300 dark:text-slate-700 cursor-not-allowed"
                          >
                            <Lock className="w-4 h-4" />
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      <details className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] px-4 py-3">
        <summary className="cursor-pointer text-sm font-semibold text-[#1E3E29] dark:text-white">Scientific Evidence Provenance</summary>
        <div className="mt-3 space-y-3">
          <button
            type="button"
            onClick={handleRunAuthorizedReferenceDemo}
            disabled={isRunningRefDemo}
            className="flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#1E3E29] dark:text-[#A7F3D0] bg-white dark:bg-[#0A120E] hover:bg-[#EDF6EB] dark:hover:bg-[#172A20] disabled:opacity-60 rounded-xl transition-colors border border-[#3F7D35]/50 whitespace-nowrap"
          >
            {isRunningRefDemo ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#3F7D35]" />
            ) : (
              <Cpu className="w-4 h-4 text-[#3F7D35] dark:text-[#34D399]" />
            )}
            <span>Reference Demo Inference</span>
          </button>
      {refDemoError && (
        <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 font-mono">
          {refDemoError}
        </div>
      )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-[11px]">
          <div className="p-2.5 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B]">
            <div className="font-mono font-bold text-[#1E3E29] dark:text-[#A7F3D0]">1. 5-Fold CV Benchmarks</div>
            <div className="text-[#53685B] dark:text-slate-400 mt-0.5">
              Prior BALLADEER n=126 Tobii 60 Hz results (RF 0.697, XGB 0.703)
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B]">
            <div className="font-mono font-bold text-[#3F7D35] dark:text-[#34D399]">2. Deployed Pipelines</div>
            <div className="text-[#53685B] dark:text-slate-400 mt-0.5">
              Live predictions from 8 verified Colab joblib models via FastAPI
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B]">
            <div className="font-mono font-bold text-[#1E3E29] dark:text-white">3. Degradation Runs</div>
            <div className="text-[#53685B] dark:text-slate-400 mt-0.5">
              Newly executed raw-sample removal + TreeExplainer SHAP shifts
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B]">
            <div className="font-mono font-bold text-slate-700 dark:text-slate-300">4. Simulated Wearable</div>
            <div className="text-[#53685B] dark:text-slate-400 mt-0.5">
              ENPR 402 synthetic IMU/PPG telemetry preview in Hardware tab
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/60">
            <div className="font-mono font-bold text-amber-800 dark:text-amber-300">5. Live Webcam Sessions</div>
            <div className="text-amber-900/80 dark:text-amber-200/80 mt-0.5">
              Unvalidated vs 60 Hz Tobii; incompatible runs block predictions
            </div>
          </div>
        </div>
        </div>
      </details>
    </div>
  );
};
