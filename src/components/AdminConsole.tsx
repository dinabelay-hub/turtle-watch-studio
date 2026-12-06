import React, { useState } from 'react';
import { AssessmentSession, AuditLogEntry, UserRole } from '../types';
import { api } from '../services/api';
import {
  ShieldCheck,
  Lock,
  Unlock,
  Trash2,
  Download,
  Users,
  CheckCircle2,
  XCircle,
  Server,
  Eye,
  RotateCcw,
  FileText,
} from 'lucide-react';

interface AdminConsoleProps {
  activeUserName: string;
  sessions: AssessmentSession[];
  auditLogs: AuditLogEntry[];
  requirePasscode: boolean;
  onToggleRequirePasscode: (enabled: boolean) => void;
  hideParticipantScores: boolean;
  onToggleHideParticipantScores: (enabled: boolean) => void;
  onRefreshSessions: () => void;
  onSelectSession: (session: AssessmentSession) => void;
  onClearAuditLogs: () => void;
  onLogAction: (action: string, detail: string) => void;
  onSwitchRole: (role: UserRole) => void;
}

export const AdminConsole: React.FC<AdminConsoleProps> = ({
  activeUserName,
  sessions,
  auditLogs,
  requirePasscode,
  onToggleRequirePasscode,
  hideParticipantScores,
  onToggleHideParticipantScores,
  onRefreshSessions,
  onSelectSession,
  onClearAuditLogs,
  onLogAction,
  onSwitchRole,
}) => {
  const [auditFilter, setAuditFilter] = useState<'all' | UserRole>('all');

  const filteredLogs =
    auditFilter === 'all' ? auditLogs : auditLogs.filter(entry => entry.role === auditFilter);

  const handleDeleteSession = async (id: string) => {
    if (window.confirm(`Permanently delete session record ${id}? This action is logged.`)) {
      await api.deleteSession(id);
      onLogAction('SESSION_DELETED', `Administrator deleted record ${id}`);
      onRefreshSessions();
    }
  };

  const handleExportAuditJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      platform: 'Turtle-Watch Studio (University of Dubai, ENPR 401)',
      policies: {
        requirePasscode,
        hideParticipantScores,
      },
      sessionCount: sessions.length,
      auditTrail: auditLogs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `turtlewatch_admin_audit_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onLogAction('AUDIT_EXPORTED', `Exported ${auditLogs.length} audit entries as JSON`);
  };

  const permissionMatrix: Array<{
    capability: string;
    ref: string;
    participant: boolean;
    researcher: boolean;
    admin: boolean;
  }> = [
    {
      capability: '9-Point Calibration & Attention Games',
      ref: 'FR-03',
      participant: true,
      researcher: true,
      admin: true,
    },
    {
      capability: 'View Cohort Registry, Heatmaps & CSV Export',
      ref: 'FR-05 / FR-06',
      participant: false,
      researcher: true,
      admin: true,
    },
    {
      capability: 'Upload Recorded CSV/JSON & What-If ML Lab',
      ref: 'FR-04',
      participant: false,
      researcher: true,
      admin: true,
    },
    {
      capability: 'View Clinical ADHD Probability & SHAP Scores',
      ref: 'NFR-04',
      participant: !hideParticipantScores,
      researcher: true,
      admin: true,
    },
    {
      capability: 'Delete Permanent Session Records',
      ref: 'FR-01',
      participant: false,
      researcher: false,
      admin: true,
    },
    {
      capability: 'Manage Passcode Policies & Access Audit Log',
      ref: 'Figure 4.2',
      participant: false,
      researcher: false,
      admin: true,
    },
  ];

  return (
    <div className="w-full max-w-7xl mx-auto space-y-6">
      {/* Admin Hero Banner */}
      <div className="bg-[#1E3E29] text-white p-6 sm:p-7 rounded-2xl border border-[#152E1E] flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center text-[#A7F3D0] shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs font-mono font-semibold text-[#A7F3D0]">
              ADMINISTRATOR GOVERNANCE CONSOLE · ENPR 401 FR-01 &amp; FIGURE 4.2
            </div>
            <h1 className="text-2xl font-bold tracking-tight mt-0.5">
              Access Policies, Data Governance &amp; Audit Trail
            </h1>
            <p className="text-sm text-white/80 mt-1 max-w-2xl">
              Exclusive administrative controls separating data governance from Clinician / Researcher decision support and Participant task execution.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onSwitchRole('researcher')}
            className="px-4 py-2.5 text-sm font-semibold text-[#1E3E29] bg-white hover:bg-[#EDF6EB] rounded-xl transition-colors"
          >
            Clinician / Researcher
          </button>
          <button
            type="button"
            onClick={() => onSwitchRole('participant')}
            className="px-4 py-2.5 text-sm font-semibold text-white bg-[#152E1E] hover:bg-[#295238] border border-white/20 rounded-xl transition-colors"
          >
            Preview Participant Mode
          </button>
        </div>
      </div>

      {/* Top 2-Column Row: Security Policies + 3-Tier Architecture Status */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Security & Privacy Policy Controls */}
        <div className="lg:col-span-7 bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-6 space-y-5">
          <div className="flex items-center gap-2.5 border-b border-[#DCE5DE] dark:border-[#21382B] pb-3">
            <Lock className="w-5 h-5 text-[#3F7D35] dark:text-[#34D399]" />
            <div>
              <h2 className="text-base font-bold text-[#1E3E29] dark:text-white">
                Access &amp; Privacy Policies (FR-01 / NFR-04)
              </h2>
              <p className="text-xs text-[#53685B] dark:text-slate-400">
                Changes take effect immediately across the splash screen and participant views.
              </p>
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B]">
              <div>
                <div className="text-sm font-bold text-[#14241B] dark:text-white">
                  Require Passcode for Researcher &amp; Admin Entry
                </div>
                <p className="text-xs text-[#53685B] dark:text-slate-400 mt-0.5">
                  When enabled, entering Researcher or Admin from the Turtle-Watch intro requires demo PIN <span className="font-mono font-bold">4010</span>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onToggleRequirePasscode(!requirePasscode)}
                className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl transition-colors shrink-0 ${
                  requirePasscode
                    ? 'bg-[#3F7D35] text-white'
                    : 'bg-white dark:bg-[#101D16] text-[#53685B] dark:text-slate-300 border border-[#DCE5DE] dark:border-[#21382B]'
                }`}
              >
                {requirePasscode ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                <span>{requirePasscode ? 'PIN ON (4010)' : '1-CLICK DEMO'}</span>
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B]">
              <div>
                <div className="text-sm font-bold text-[#14241B] dark:text-white">
                  Hide Clinical ADHD Scores in Participant Mode (NFR-04)
                </div>
                <p className="text-xs text-[#53685B] dark:text-slate-400 mt-0.5">
                  Ensures children/participants see only a friendly completion message while saving full RF + XGBoost SHAP privately.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onToggleHideParticipantScores(!hideParticipantScores)}
                className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl transition-colors shrink-0 ${
                  hideParticipantScores
                    ? 'bg-[#3F7D35] text-white'
                    : 'bg-amber-100 text-amber-800 border border-amber-300'
                }`}
              >
                <span>{hideParticipantScores ? 'PROTECTED' : 'VISIBLE'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* 3-Tier Architecture & System Status (Figure 4.1) */}
        <div className="lg:col-span-5 bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-6 space-y-4">
          <div className="flex items-center gap-2.5 border-b border-[#DCE5DE] dark:border-[#21382B] pb-3">
            <Server className="w-5 h-5 text-[#3F7D35] dark:text-[#34D399]" />
            <div>
              <h2 className="text-base font-bold text-[#1E3E29] dark:text-white">
                3-Tier Architecture Status (Fig. 4.1)
              </h2>
              <p className="text-xs text-[#53685B] dark:text-slate-400">
                Section 4.2.1 Software Blueprint Alignment
              </p>
            </div>
          </div>

          <div className="space-y-3 text-xs">
            <div className="p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B]">
              <div className="font-mono font-bold text-[#3F7D35] dark:text-[#34D399]">
                TIER 1 · REACT CLIENT + BROWSER ML
              </div>
              <div className="text-[#14241B] dark:text-slate-200 mt-1">
                MediaPipe 3D Iris gaze capture, BALLADEER games, and local Dual RF + XGBoost SHAP inference running in browser.
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B]">
              <div className="font-mono font-bold text-[#1E3E29] dark:text-[#A7F3D0]">
                TIER 2 · REST API LAYER
              </div>
              <div className="text-[#14241B] dark:text-slate-200 mt-1">
                Express REST API (<code className="font-mono">/api/sessions</code>) in local mode with automatic browser persistence fallback on static Vercel deploys.
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] flex items-center justify-between">
              <div>
                <div className="font-mono font-bold text-[#1E3E29] dark:text-[#A7F3D0]">
                  TIER 3 · SESSION PERSISTENCE
                </div>
                <div className="text-[#53685B] dark:text-slate-400 mt-0.5">
                  Stored Screening Records / Audit Events
                </div>
              </div>
              <div className="text-right font-mono font-bold text-base text-[#1E3E29] dark:text-white tabular-nums">
                {sessions.length} / {auditLogs.length}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Role Permission Matrix */}
      <div className="bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] overflow-hidden">
        <div className="p-5 border-b border-[#DCE5DE] dark:border-[#21382B] flex items-center gap-2.5">
          <Users className="w-5 h-5 text-[#3F7D35] dark:text-[#34D399]" />
          <div>
            <h2 className="text-base font-bold text-[#1E3E29] dark:text-white">
              Role-Based Access Matrix (FR-01)
            </h2>
            <p className="text-xs text-[#53685B] dark:text-slate-400">
              Clear separation of permissions across Participant, Researcher, and Administrator actors.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#F6F8F6] dark:bg-[#0A120E] text-xs font-mono text-[#53685B] dark:text-slate-400 border-b border-[#DCE5DE] dark:border-[#21382B]">
              <tr>
                <th className="px-5 py-3.5">Capability</th>
                <th className="px-4 py-3.5">Report Ref</th>
                <th className="px-4 py-3.5 text-center">Participant</th>
                <th className="px-4 py-3.5 text-center">Clinician / Researcher</th>
                <th className="px-4 py-3.5 text-center">Administrator</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5DE]/70 dark:divide-[#21382B]">
              {permissionMatrix.map(row => (
                <tr key={row.capability}>
                  <td className="px-5 py-3.5 font-medium text-[#14241B] dark:text-white">
                    {row.capability}
                  </td>
                  <td className="px-4 py-3.5 font-mono text-xs text-[#53685B] dark:text-slate-400">
                    {row.ref}
                  </td>
                  <td className="px-4 py-3.5 text-center">
                    {row.participant ? (
                      <CheckCircle2 className="w-5 h-5 text-[#3F7D35] dark:text-[#34D399] inline" />
                    ) : (
                      <XCircle className="w-5 h-5 text-slate-300 dark:text-slate-700 inline" />
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-center">
                    {row.researcher ? (
                      <CheckCircle2 className="w-5 h-5 text-[#3F7D35] dark:text-[#34D399] inline" />
                    ) : (
                      <XCircle className="w-5 h-5 text-slate-300 dark:text-slate-700 inline" />
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-center">
                    {row.admin ? (
                      <CheckCircle2 className="w-5 h-5 text-[#3F7D35] dark:text-[#34D399] inline" />
                    ) : (
                      <XCircle className="w-5 h-5 text-slate-300 dark:text-slate-700 inline" />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bottom 2-Column Row: Exclusive Record Deletion + Live Audit Log */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Exclusive Session Data Governance */}
        <div className="lg:col-span-5 bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-[#DCE5DE] dark:border-[#21382B] pb-3">
            <div>
              <h2 className="text-base font-bold text-[#1E3E29] dark:text-white">
                Session Record Governance
              </h2>
              <p className="text-xs text-[#53685B] dark:text-slate-400">
                Only Administrators can permanently remove cohort records.
              </p>
            </div>
            <span className="text-xs font-mono font-bold text-[#3F7D35] dark:text-[#34D399]">
              {sessions.length} total
            </span>
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-[#DCE5DE]/70 dark:divide-[#21382B]">
            {sessions.length === 0 ? (
              <div className="py-6 text-sm text-center text-[#53685B] dark:text-slate-400">
                No sessions stored yet.
              </div>
            ) : (
              sessions.map(s => (
                <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-mono font-bold text-[#14241B] dark:text-white truncate">
                      {s.id} · {s.participantId}
                    </div>
                    <div className="text-xs text-[#53685B] dark:text-slate-400 font-mono">
                      SQI {s.sqi.score} · Role: {s.createdByRole ?? 'researcher'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onSelectSession(s)}
                      title="Inspect Session"
                      className="p-2 text-[#53685B] hover:text-[#1E3E29] dark:hover:text-white rounded-lg hover:bg-[#F6F8F6] dark:hover:bg-[#172A20] transition-colors"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSession(s.id)}
                      title="Permanently Delete Session"
                      className="p-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Full Access & Session Audit Log */}
        <div className="lg:col-span-7 bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE5DE] dark:border-[#21382B] pb-3">
            <div className="flex items-center gap-2.5">
              <FileText className="w-5 h-5 text-[#3F7D35] dark:text-[#34D399]" />
              <div>
                <h2 className="text-base font-bold text-[#1E3E29] dark:text-white">
                  Access &amp; Activity Audit Log
                </h2>
                <p className="text-xs text-[#53685B] dark:text-slate-400">
                  Real-time trace of role access, imports, exports, and deletions.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportAuditJson}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1E3E29] dark:text-slate-200 bg-[#F6F8F6] dark:bg-[#0A120E] hover:bg-[#EDF6EB] dark:hover:bg-[#172A20] border border-[#DCE5DE] dark:border-[#21382B] rounded-lg transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-[#3F7D35] dark:text-[#34D399]" />
                <span>Export JSON</span>
              </button>
              <button
                type="button"
                onClick={onClearAuditLogs}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#53685B] hover:text-rose-600 bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-lg transition-colors"
                title="Clear browser audit trail"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            </div>
          </div>

          {/* Role Filter Strip */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(['all', 'admin', 'researcher', 'participant'] as const).map(f => (
              <button
                key={f}
                type="button"
                onClick={() => setAuditFilter(f)}
                className={`px-3 py-1 rounded-lg font-medium capitalize transition-colors ${
                  auditFilter === f
                    ? 'bg-[#1E3E29] dark:bg-[#3F7D35] text-white font-semibold'
                    : 'bg-[#F6F8F6] dark:bg-[#0A120E] text-[#53685B] dark:text-slate-400 border border-[#DCE5DE] dark:border-[#21382B]'
                }`}
              >
                {f}
              </button>
            ))}
          </div>

          <div className="max-h-64 overflow-y-auto divide-y divide-[#DCE5DE]/70 dark:divide-[#21382B] text-xs font-mono">
            {filteredLogs.length === 0 ? (
              <div className="py-6 text-center text-[#53685B] dark:text-slate-400">
                No audit events match this filter yet.
              </div>
            ) : (
              filteredLogs.map(entry => (
                <div key={entry.id} className="py-2.5 flex flex-wrap items-center gap-2.5">
                  <span className="text-[#53685B] dark:text-slate-400 tabular-nums shrink-0">
                    {new Date(entry.timestamp).toLocaleTimeString()}
                  </span>
                  <span className="font-bold uppercase text-[#1E3E29] dark:text-[#A7F3D0] shrink-0">
                    [{entry.role === 'researcher' ? 'clinician/researcher' : entry.role}]
                  </span>
                  <span className="font-semibold text-[#3F7D35] dark:text-[#34D399] shrink-0">
                    {entry.action}
                  </span>
                  <span className="font-sans text-[#14241B] dark:text-slate-200">
                    {entry.detail}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
