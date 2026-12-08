import React, { useEffect, useState } from 'react';
import { AssessmentSession, AuditLogEntry, UserRole } from '../types';
import { api, AuthenticatedUser } from '../services/api';
import {
  ShieldCheck,
  Lock,
  Trash2,
  Download,
  Users,
  CheckCircle2,
  XCircle,
  Server,
  Eye,
  FileText,
  UserPlus,
  Loader2,
  AlertCircle,
} from 'lucide-react';

interface AdminConsoleProps {
  activeUserName: string;
  currentUserId?: string;
  sessions: AssessmentSession[];
  auditLogs: AuditLogEntry[];
  researchCollectionEnabled: boolean;
  onRefreshSessions: () => void;
  onRefreshAuditLogs: () => void;
  onSelectSession: (session: AssessmentSession) => void;
  onLogAction: (action: string, detail: string) => void;
  onSwitchRole: (role: UserRole) => void;
}

export const AdminConsole: React.FC<AdminConsoleProps> = ({
  currentUserId,
  sessions,
  auditLogs,
  researchCollectionEnabled,
  onRefreshSessions,
  onRefreshAuditLogs,
  onSelectSession,
  onLogAction,
  onSwitchRole,
}) => {
  const [auditFilter, setAuditFilter] = useState<'all' | UserRole>('all');
  const [users, setUsers] = useState<AuthenticatedUser[]>([]);
  const [isLoadingUsers, setIsLoadingUsers] = useState<boolean>(false);
  const [newEmail, setNewEmail] = useState<string>('');
  const [newDisplayName, setNewDisplayName] = useState<string>('');
  const [newRole, setNewRole] = useState<UserRole>('researcher');
  const [newPassword, setNewPassword] = useState<string>('');
  const [userFormError, setUserFormError] = useState<string>('');
  const [userFormSuccess, setUserFormSuccess] = useState<string>('');
  const [isCreatingUser, setIsCreatingUser] = useState<boolean>(false);
  const [deleteError, setDeleteError] = useState<string>('');

  const loadUsers = async () => {
    setIsLoadingUsers(true);
    try {
      const list = await api.listUsers();
      setUsers(list);
    } catch {
      // Handled gracefully
    } finally {
      setIsLoadingUsers(false);
    }
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const filteredLogs =
    auditFilter === 'all' ? auditLogs : auditLogs.filter(entry => entry.role === auditFilter);

  const handleDeleteSession = async (id: string) => {
    setDeleteError('');
    if (window.confirm(`Permanently delete session record ${id} from PostgreSQL? This action is audited.`)) {
      try {
        await api.deleteSession(id);
        onRefreshSessions();
        onRefreshAuditLogs();
      } catch (err: any) {
        setDeleteError(err?.message || 'Failed to delete session record.');
      }
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserFormError('');
    setUserFormSuccess('');
    setIsCreatingUser(true);
    try {
      const created = await api.createUser({
        email: newEmail.trim(),
        displayName: newDisplayName.trim(),
        role: newRole,
        password: newPassword,
      });
      setNewEmail('');
      setNewDisplayName('');
      setNewPassword('');
      setUserFormSuccess(`Created ${created.role} account for ${created.email}.`);
      await loadUsers();
      onRefreshAuditLogs();
    } catch (err: any) {
      setUserFormError(err?.message || 'Unable to create user account.');
    } finally {
      setIsCreatingUser(false);
    }
  };

  const handleToggleUserStatus = async (user: AuthenticatedUser) => {
    try {
      await api.setUserActive(user.id, !user.isActive);
      await loadUsers();
      onRefreshAuditLogs();
    } catch (err: any) {
      setUserFormError(err?.message || 'Unable to update account status.');
    }
  };

  const handleExportAuditJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      platform: 'Turtle-Watch Studio (University of Dubai, ENPR 401)',
      policies: {
        hideParticipantScores: true,
        serverSideAuthEnforced: true,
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
    onLogAction('AUDIT_EXPORTED', `Exported ${auditLogs.length} PostgreSQL audit entries as JSON`);
  };

  const permissionMatrix: Array<{
    capability: string;
    ref: string;
    participant: boolean;
    researcher: boolean;
    admin: boolean;
  }> = [
    {
      capability: '9-Point Calibration & Ephemeral Guest Assessment (Zero Persistence)',
      ref: 'FR-03',
      participant: true,
      researcher: true,
      admin: true,
    },
    {
      capability: 'View Consented Cohort Registry, Heatmaps & CSV Export',
      ref: 'FR-05 / FR-06',
      participant: false,
      researcher: true,
      admin: true,
    },
    {
      capability: 'Raw-Sample Degradation Lab & Fitted Colab ML Inference',
      ref: 'FR-04',
      participant: false,
      researcher: true,
      admin: true,
    },
    {
      capability: 'View Clinical ADHD Probability & TreeExplainer SHAP Scores',
      ref: 'NFR-04',
      participant: false,
      researcher: true,
      admin: true,
    },
    {
      capability: 'Delete Permanent PostgreSQL Session Records',
      ref: 'FR-01',
      participant: false,
      researcher: false,
      admin: true,
    },
    {
      capability: 'Provision Accounts, Governance Policies & Audit Trail',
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
              Access Policies, Staff Accounts &amp; PostgreSQL Audit Trail
            </h1>
            <p className="text-sm text-white/80 mt-1 max-w-2xl">
              Server-enforced administrative controls managing authorized accounts, participant privacy policies, PostgreSQL record governance, and immutable audit logs.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onSwitchRole('researcher')}
            className="px-4 py-2.5 text-sm font-semibold text-[#1E3E29] bg-white hover:bg-[#EDF6EB] rounded-xl transition-colors"
          >
            Clinician / Researcher View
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
                Server-Enforced Access &amp; Privacy Policies (FR-01 / NFR-04)
              </h2>
              <p className="text-xs text-[#53685B] dark:text-slate-400">
                Authentication is always enforced server-side via scrypt password hashing, HTTP-only session cookies, and CSRF validation.
              </p>
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B]">
              <div>
                <div className="text-sm font-bold text-[#14241B] dark:text-white">
                  Server-Side Authentication &amp; Role Enforcement
                </div>
                <p className="text-xs text-[#53685B] dark:text-slate-400 mt-0.5">
                  All session queries, CSV exports, ML endpoints, and admin actions require a valid server-verified session cookie and CSRF token. Guest assessments are never saved.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl bg-[#3F7D35] text-white shrink-0">
                <Lock className="w-3.5 h-3.5" />
                <span>ALWAYS ENFORCED</span>
              </span>
            </div>

            <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B]">
              <div>
                <div className="text-sm font-bold text-[#14241B] dark:text-white">
                  Hide Clinical ADHD Scores in Participant Mode (NFR-04)
                </div>
                <p className="text-xs text-[#53685B] dark:text-slate-400 mt-0.5">
                  Persisted in PostgreSQL. Ensures children/participants see only a friendly completion message while clinicians inspect full RF + XGBoost SHAP privately.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl shrink-0 bg-[#3F7D35] text-white">
                PROTECTED
              </span>
            </div>
          </div>
        </div>

        {/* 3-Tier Architecture & System Status (Figure 4.1) */}
        <div className="lg:col-span-5 bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-6 space-y-4">
          <div className="flex items-center gap-2.5 border-b border-[#DCE5DE] dark:border-[#21382B] pb-3">
            <Server className="w-5 h-5 text-[#3F7D35] dark:text-[#34D399]" />
            <div>
              <h2 className="text-base font-bold text-[#1E3E29] dark:text-white">
                Production 3-Tier Architecture (Fig. 4.1)
              </h2>
              <p className="text-xs text-[#53685B] dark:text-slate-400">
                Section 4.2.1 Blueprint · Verified Stage 5 Stack
              </p>
            </div>
          </div>

          <div className="space-y-3 text-xs">
            <div className="p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B]">
              <div className="font-mono font-bold text-[#3F7D35] dark:text-[#34D399]">
                TIER 1 · REACT SPA + BALLADEER TASKS
              </div>
              <div className="text-[#14241B] dark:text-slate-200 mt-1">
                9-point webcam calibration, 4-block Robots &amp; 3-level Slackline tasks with zero browser storage of research records or guest data.
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B]">
              <div className="font-mono font-bold text-[#1E3E29] dark:text-[#A7F3D0]">
                TIER 2 · EXPRESS AUTH GATEWAY + FASTAPI ML
              </div>
              <div className="text-[#14241B] dark:text-slate-200 mt-1">
                Authenticated REST API (<code className="font-mono">/api/*</code>) proxying with <code className="font-mono">X-API-Key</code> to private FastAPI serving all 8 verified Colab pipelines &amp; TreeExplainer SHAP.
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] flex items-center justify-between">
              <div>
                <div className="font-mono font-bold text-[#1E3E29] dark:text-[#A7F3D0]">
                  TIER 3 · POSTGRESQL PERSISTENCE
                </div>
                <div className="text-[#53685B] dark:text-slate-400 mt-0.5">
                  Consented Sessions / Audit Events / Staff Accounts
                </div>
              </div>
              <div className="text-right font-mono font-bold text-base text-[#1E3E29] dark:text-white tabular-nums">
                {sessions.length} / {auditLogs.length} / {users.length}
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
              Enforced on the Express backend across Guest Participant, Researcher, and Administrator actors.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#F6F8F6] dark:bg-[#0A120E] text-xs font-mono text-[#53685B] dark:text-slate-400 border-b border-[#DCE5DE] dark:border-[#21382B]">
              <tr>
                <th className="px-5 py-3.5">Capability</th>
                <th className="px-4 py-3.5">Report Ref</th>
                <th className="px-4 py-3.5 text-center">Guest Participant</th>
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

      {/* Bottom 2-Column Row: Exclusive Record Deletion + Live PostgreSQL Audit Log */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Exclusive Session Data Governance */}
        <div className="lg:col-span-5 bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-[#DCE5DE] dark:border-[#21382B] pb-3">
            <div>
              <h2 className="text-base font-bold text-[#1E3E29] dark:text-white">
                Session Record Governance
              </h2>
              <p className="text-xs text-[#53685B] dark:text-slate-400">
                Only Administrators can permanently delete PostgreSQL cohort records.
              </p>
            </div>
            <span className="text-xs font-mono font-bold text-[#3F7D35] dark:text-[#34D399]">
              {sessions.length} total
            </span>
          </div>

          {deleteError && (
            <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300">
              {deleteError}
            </div>
          )}

          <div className="max-h-72 overflow-y-auto divide-y divide-[#DCE5DE]/70 dark:divide-[#21382B]">
            {sessions.length === 0 ? (
              <div className="py-6 text-sm text-center text-[#53685B] dark:text-slate-400">
                No consented sessions stored in PostgreSQL yet.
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

        {/* Full PostgreSQL Access & Session Audit Log */}
        <div className="lg:col-span-7 bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE5DE] dark:border-[#21382B] pb-3">
            <div className="flex items-center gap-2.5">
              <FileText className="w-5 h-5 text-[#3F7D35] dark:text-[#34D399]" />
              <div>
                <h2 className="text-base font-bold text-[#1E3E29] dark:text-white">
                  PostgreSQL Access &amp; Activity Audit Log
                </h2>
                <p className="text-xs text-[#53685B] dark:text-slate-400">
                  Server-recorded immutable trail of logins, account actions, saves, exports, and deletions.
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
      <details className="rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] bg-white dark:bg-[#101D16] p-4">
        <summary className="cursor-pointer text-sm font-semibold text-[#1E3E29] dark:text-white">Account management</summary>
        <div className="mt-4">
      {/* Staff Account Provisioning & Directory */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-6 space-y-4">
          <div className="flex items-center gap-2.5 border-b border-[#DCE5DE] dark:border-[#21382B] pb-3">
            <UserPlus className="w-5 h-5 text-[#3F7D35] dark:text-[#34D399]" />
            <div>
              <h2 className="text-base font-bold text-[#1E3E29] dark:text-white">
                Provision Authorized Account
              </h2>
              <p className="text-xs text-[#53685B] dark:text-slate-400">
                Create Participant, Clinician / Researcher, or Administrator accounts.
              </p>
            </div>
          </div>

          <form onSubmit={handleCreateUser} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-[#1E3E29] dark:text-slate-200 mb-1">
                Full Name
              </label>
              <input
                type="text"
                required
                minLength={2}
                value={newDisplayName}
                onChange={e => setNewDisplayName(e.target.value)}
                placeholder="Dr. Amina Al-Mansoori"
                className="w-full px-3 py-2 text-sm bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl text-[#14241B] dark:text-white"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#1E3E29] dark:text-slate-200 mb-1">
                  Email
                </label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={e => setNewEmail(e.target.value)}
                  placeholder="clinician@ud.ac.ae"
                  className="w-full px-3 py-2 text-sm bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl text-[#14241B] dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#1E3E29] dark:text-slate-200 mb-1">
                  Role
                </label>
                <select
                  value={newRole}
                  onChange={e => setNewRole(e.target.value as UserRole)}
                  className="w-full px-3 py-2 text-sm bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl text-[#14241B] dark:text-white"
                >
                  <option value="researcher">Clinician / Researcher</option>
                  <option value="participant">Participant</option>
                  <option value="admin">Administrator</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1E3E29] dark:text-slate-200 mb-1">
                Initial Password (min 10 characters)
              </label>
              <input
                type="password"
                required
                minLength={10}
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
                placeholder="Strong passphrase (10+ chars)"
                className="w-full px-3 py-2 text-sm bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl text-[#14241B] dark:text-white"
              />
            </div>

            {userFormError && (
              <div className="flex items-start gap-2 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{userFormError}</span>
              </div>
            )}

            {userFormSuccess && (
              <div className="p-2.5 rounded-xl bg-[#EDF6EB] dark:bg-[#152E1E] text-xs text-[#1E3E29] dark:text-[#A7F3D0] font-medium">
                {userFormSuccess}
              </div>
            )}

            <button
              type="submit"
              disabled={isCreatingUser}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-bold text-white bg-[#1E3E29] hover:bg-[#152E1E] dark:bg-[#3F7D35] dark:hover:bg-[#5A9E47] disabled:opacity-60 rounded-xl transition-colors"
            >
              {isCreatingUser ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
              <span>Create Authorized Account</span>
            </button>
          </form>
        </div>

        <div className="lg:col-span-7 bg-white dark:bg-[#101D16] rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-[#DCE5DE] dark:border-[#21382B] pb-3">
            <div className="flex items-center gap-2.5">
              <Users className="w-5 h-5 text-[#3F7D35] dark:text-[#34D399]" />
              <div>
                <h2 className="text-base font-bold text-[#1E3E29] dark:text-white">
                  Authorized Account Directory
                </h2>
                <p className="text-xs text-[#53685B] dark:text-slate-400">
                  Deactivating an account immediately revokes its active server sessions.
                </p>
              </div>
            </div>
            <span className="text-xs font-mono font-bold text-[#3F7D35] dark:text-[#34D399]">
              {users.length} accounts
            </span>
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-[#DCE5DE]/70 dark:divide-[#21382B]">
            {isLoadingUsers ? (
              <div className="py-6 text-center text-xs text-[#53685B] dark:text-slate-400">
                Loading accounts...
              </div>
            ) : users.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#53685B] dark:text-slate-400">
                No accounts found.
              </div>
            ) : (
              users.map(user => (
                <div key={user.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[#14241B] dark:text-white truncate">
                      {user.displayName}{' '}
                      <span className="text-xs font-mono font-semibold text-[#3F7D35] dark:text-[#34D399] uppercase">
                        [{user.role}]
                      </span>
                    </div>
                    <div className="text-xs font-mono text-[#53685B] dark:text-slate-400 truncate">
                      {user.email}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`text-xs font-mono font-bold ${
                        user.isActive ? 'text-[#3F7D35] dark:text-[#34D399]' : 'text-rose-600'
                      }`}
                    >
                      {user.isActive ? 'ACTIVE' : 'DISABLED'}
                    </span>
                    {user.id !== currentUserId && (
                      <button
                        type="button"
                        onClick={() => handleToggleUserStatus(user)}
                        className="px-2.5 py-1 text-xs font-semibold rounded-lg border border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-300 hover:bg-[#F6F8F6] dark:hover:bg-[#172A20]"
                      >
                        {user.isActive ? 'Disable' : 'Enable'}
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

        </div>
      </details>
      <ResearchConsentPanel enabled={researchCollectionEnabled} />
    </div>
  );
};
function ResearchConsentPanel({ enabled }: { enabled: boolean }) {
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const field = 'w-full rounded-xl border border-[#DCE5DE] dark:border-[#21382B] bg-[#F6F8F6] dark:bg-[#0A120E] p-2.5 text-sm';

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setSaving(true);
    setMessage('');
    try {
      await api.verifyResearchConsent(String(values.get('participantId')).trim(),
        values.get('consentKind') === 'guardian' ? 'guardian' : 'adult',
        String(values.get('receiptRef')).trim());
      form.reset();
      setMessage('Consent verification recorded.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to record consent verification.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <details className="rounded-2xl border border-[#DCE5DE] dark:border-[#21382B] bg-white dark:bg-[#101D16] p-4">
      <summary className="cursor-pointer text-sm font-semibold">Research consent</summary>
      {enabled ? (
        <form onSubmit={handleSubmit} className="mt-4 space-y-3 text-sm">
          <div className="grid gap-3 sm:grid-cols-3">
            <label>Patient ID<input className={field} name="participantId" required maxLength={64} /></label>
            <label>Verified consent<select className={field} name="consentKind" required>
              <option value="adult">Adult consent</option>
              <option value="guardian">Guardian permission and applicable participant assent</option>
            </select></label>
            <label>Opaque receipt reference<input className={field} name="receiptRef" required maxLength={80} /></label>
          </div>
          <label className="flex gap-2"><input type="checkbox" required />
            I verified the consent documentation for this Patient ID under the approved study.
          </label>
          <button className="rounded-xl bg-[#3F7D35] px-4 py-2 font-semibold text-white disabled:opacity-50" disabled={saving}>
            Record consent verification
          </button>
          {message && <p role="status">{message}</p>}
        </form>
      ) : <p className="mt-3 text-sm">Research collection is paused pending institutional approval.</p>}
    </details>
  );
}
