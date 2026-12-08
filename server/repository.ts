/**
 * Parameterized PostgreSQL Repository for Turtle-Watch Studio
 *
 * Handles:
 * - Authorized users & server-side auth sessions
 * - Pseudonymized participants (no personal identifiers)
 * - Consented assessment sessions with normalized SQI, extracted features,
 *   model predictions & SHAP explanations
 * - Audit events & application policies
 *
 * Privacy invariants:
 * - Parameterized SQL ($1, $2, ...) everywhere.
 * - Never stores raw webcam video frames or guest assessments.
 */

import crypto from 'crypto';
import type { DatabaseHandle, QueryRunner } from './db';
import type {
  AssessmentSession,
  AuditLogEntry,
  MLPrediction,
  SecondaryModelPrediction,
  UserRole,
} from '../src/types';

export interface DbUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  passwordHash: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PublicUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
}

export interface DbAuthSession {
  tokenHash: string;
  userId: string;
  csrfToken: string;
  expiresAt: string;
  user: PublicUser;
}

const DEFAULT_MODEL_VERSION = 'balladeer-colab-v1';

function safeJson(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return JSON.stringify(value);
}

function parseJsonField<T>(value: unknown): T | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return undefined;
    }
  }
  return value as T;
}

export class TurtleWatchRepository {
  private readonly db: DatabaseHandle;

  constructor(db: DatabaseHandle) {
    this.db = db;
  }

  // ---------------------------------------------------------------------------
  // Users & Authentication Sessions
  // ---------------------------------------------------------------------------

  async countUsers(): Promise<number> {
    const res = await this.db.query<{ count: string | number }>('SELECT COUNT(*) AS count FROM users');
    return Number(res.rows[0]?.count ?? 0);
  }

  async countAdmins(): Promise<number> {
    const res = await this.db.query<{ count: string | number }>(
      "SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND is_active = TRUE"
    );
    return Number(res.rows[0]?.count ?? 0);
  }

  async findUserByEmail(email: string): Promise<DbUser | null> {
    const res = await this.db.query(
      `SELECT id, email, display_name, role, password_hash, is_active, created_at, updated_at
       FROM users
       WHERE LOWER(email) = LOWER($1)
       LIMIT 1`,
      [email.trim()]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      role: row.role as UserRole,
      passwordHash: row.password_hash,
      isActive: Boolean(row.is_active),
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }

  async createUser(input: {
    email: string;
    displayName: string;
    role: UserRole;
    passwordHash: string;
    privacyNoticeAcknowledged?: boolean;
  }, runner: QueryRunner = this.db): Promise<PublicUser> {
    const id = `USR-${crypto.randomUUID()}`;
    const normalizedEmail = input.email.trim().toLowerCase();
    const res = await runner.query(
      `INSERT INTO users (id, email, display_name, role, password_hash, is_active, privacy_notice_acknowledged_at)
       VALUES ($1, $2, $3, $4, $5, TRUE, CASE WHEN $6::boolean THEN NOW() END)
       RETURNING id, email, display_name, role, is_active, created_at`,
      [id, normalizedEmail, input.displayName.trim(), input.role, input.passwordHash, input.privacyNoticeAcknowledged ?? false]
    );
    const row = res.rows[0];
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      role: row.role as UserRole,
      isActive: Boolean(row.is_active),
      createdAt: new Date(row.created_at).toISOString(),
    };
  }

  async createInitialAdmin(input: { email: string; displayName: string; passwordHash: string }): Promise<PublicUser | null> {
    return this.db.transaction(async (transaction) => {
      await transaction.exec('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
      const existing = await transaction.query("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1");
      if (existing.rowCount > 0) return null;
      return this.createUser({ ...input, role: 'admin' }, transaction);
    });
  }

  async listUsers(): Promise<PublicUser[]> {
    const res = await this.db.query(
      `SELECT id, email, display_name, role, is_active, created_at
       FROM users
       ORDER BY created_at ASC`
    );
    return res.rows.map((row) => ({
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      role: row.role as UserRole,
      isActive: Boolean(row.is_active),
      createdAt: new Date(row.created_at).toISOString(),
    }));
  }

  async setUserActive(userId: string, isActive: boolean): Promise<boolean> {
    const res = await this.db.query(
      `UPDATE users SET is_active = $2, updated_at = NOW() WHERE id = $1 RETURNING id`,
      [userId, isActive]
    );
    if (!isActive) {
      await this.db.query('DELETE FROM auth_sessions WHERE user_id = $1', [userId]);
    }
    return res.rows.length > 0;
  }

  async createAuthSession(input: {
    tokenHash: string;
    userId: string;
    csrfToken: string;
    expiresAt: Date;
    ipHash?: string | null;
    userAgent?: string | null;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO auth_sessions (token_hash, user_id, csrf_token, expires_at, ip_hash, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        input.tokenHash,
        input.userId,
        input.csrfToken,
        input.expiresAt.toISOString(),
        input.ipHash ?? null,
        input.userAgent ? input.userAgent.slice(0, 250) : null,
      ]
    );
  }

  async getAuthSessionByTokenHash(tokenHash: string): Promise<DbAuthSession | null> {
    const res = await this.db.query(
      `SELECT
         s.token_hash, s.user_id, s.csrf_token, s.expires_at,
         u.id AS u_id, u.email, u.display_name, u.role, u.is_active, u.created_at AS u_created_at
       FROM auth_sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1
         AND s.expires_at > NOW()
         AND u.is_active = TRUE
       LIMIT 1`,
      [tokenHash]
    );
    const row = res.rows[0];
    if (!row) return null;

    await this.db.query('UPDATE auth_sessions SET last_seen_at = NOW() WHERE token_hash = $1', [
      tokenHash,
    ]);

    return {
      tokenHash: row.token_hash,
      userId: row.user_id,
      csrfToken: row.csrf_token,
      expiresAt: new Date(row.expires_at).toISOString(),
      user: {
        id: row.u_id,
        email: row.email,
        displayName: row.display_name,
        role: row.role as UserRole,
        isActive: Boolean(row.is_active),
        createdAt: new Date(row.u_created_at).toISOString(),
      },
    };
  }

  async deleteAuthSession(tokenHash: string): Promise<void> {
    await this.db.query('DELETE FROM auth_sessions WHERE token_hash = $1', [tokenHash]);
  }

  async purgeExpiredAuthSessions(): Promise<void> {
    await this.db.query('DELETE FROM auth_sessions WHERE expires_at <= NOW()');
  }

  // ---------------------------------------------------------------------------
  // Consented Assessment Sessions (Normalized PostgreSQL Persistence)
  // ---------------------------------------------------------------------------

  async verifyResearchConsent(
    pseudonym: string, approvalRef: string, consentKind: 'adult' | 'guardian',
    receiptRef: string, verifiedBy: string
  ): Promise<void> {
    await this.db.query(
      `INSERT INTO research_consent (pseudonym, approval_ref, consent_kind, receipt_ref, verified_by)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (pseudonym, approval_ref) DO UPDATE SET consent_kind = EXCLUDED.consent_kind,
         receipt_ref = EXCLUDED.receipt_ref, verified_by = EXCLUDED.verified_by, verified_at = NOW()`,
      [pseudonym, approvalRef, consentKind, receiptRef, verifiedBy]
    );
  }

  async getResearchConsent(pseudonym: string, approvalRef: string, age: number, runner: QueryRunner = this.db) {
    const result = await runner.query(
      `SELECT approval_ref, consent_kind, receipt_ref, verified_at FROM research_consent
       WHERE pseudonym = $1 AND approval_ref = $2 AND consent_kind = $3`,
      [pseudonym, approvalRef, age < 18 ? 'guardian' : 'adult']
    );
    return result.rows[0] ?? null;
  }

  async saveAssessmentSession(
    session: AssessmentSession,
    actor: { userId: string; role: UserRole; displayName: string },
    approvalRef: string
  ): Promise<AssessmentSession> {
    const sessionId =
      session.id && typeof session.id === 'string' && session.id.trim().length > 0
        ? session.id.trim().slice(0, 64)
        : `SES-${Date.now().toString(36).toUpperCase()}`;

    const pseudonym = String(session.participantId || '')
      .trim()
      .slice(0, 64);
    if (!pseudonym) {
      throw new Error('participantId (pseudonym) is required for consented sessions.');
    }

    const age = Number(session.participantAge);
    if (!Number.isFinite(age) || age <= 0 || age > 120) {
      throw new Error('participantAge must be a finite number between 1 and 120.');
    }

    const gender: 'M' | 'F' = session.participantGender === 'F' ? 'F' : 'M';
    const clinicalGroup =
      session.clinicalGroup === 'ADHD' || session.clinicalGroup === 'Control'
        ? session.clinicalGroup
        : 'Unknown';

    const createdAt = session.createdAt ? new Date(session.createdAt).toISOString() : new Date().toISOString();

    // Defensive privacy filter: never persist raw video or data URLs
    const sanitizedGazeSummary = Array.isArray(session.gazePointsSummary)
      ? session.gazePointsSummary.slice(-200).map((pt) => ({
          t: Number(pt.t) || 0,
          x: Number(pt.x) || 0,
          y: Number(pt.y) || 0,
          valid: Boolean(pt.valid),
        }))
      : null;

    await this.db.transaction(async (tx) => {
      const consent = await this.getResearchConsent(pseudonym, approvalRef, age, tx);
      if (!consent) throw new Error('Verified research consent for this Patient ID and age is required.');

      // 1. Upsert pseudonymized participant record (no direct PII)
      await tx.query(
        `INSERT INTO participants (pseudonym, age_years, gender, clinical_group, consented, updated_at)
         VALUES ($1, $2, $3, $4, TRUE, NOW())
         ON CONFLICT (pseudonym) DO UPDATE SET
           age_years = EXCLUDED.age_years,
           gender = EXCLUDED.gender,
           clinical_group = CASE
             WHEN EXCLUDED.clinical_group <> 'Unknown' THEN EXCLUDED.clinical_group
             ELSE participants.clinical_group
           END,
           updated_at = NOW()`,
        [pseudonym, age, gender, clinicalGroup]
      );

      // 2. Insert/Update assessment session
      const sessionWrite = await tx.query(
        `INSERT INTO assessment_sessions (
           id, participant_pseudonym, created_by_user_id, created_by_role, created_by_name,
           status, task_protocol, evidence_category, video_id, video_title,
           duration_seconds, valid_gaze_seconds, total_gaze_samples, interruption_count, longest_gap_seconds,
           behavioral_metrics, interruptions, gaze_points_summary, compatibility_report,
           inference_error, notes, state_history, created_at
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9, $10,
           $11, $12, $13, $14, $15,
           $16::jsonb, $17::jsonb, $18::jsonb, $19::jsonb,
           $20, $21, $22::jsonb, $23
         )
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           evidence_category = EXCLUDED.evidence_category,
           compatibility_report = EXCLUDED.compatibility_report,
           inference_error = EXCLUDED.inference_error,
           notes = EXCLUDED.notes
         WHERE EXCLUDED.created_by_role <> 'participant'
            OR (assessment_sessions.created_by_user_id = EXCLUDED.created_by_user_id
                AND assessment_sessions.participant_pseudonym = EXCLUDED.participant_pseudonym)
         RETURNING id`,
        [
          sessionId,
          pseudonym,
          actor.userId,
          actor.role,
          actor.displayName,
          session.status || 'COMPLETED',
          session.taskProtocol ?? null,
          session.evidenceCategory ?? null,
          session.videoId || 'balladeer-battery',
          session.videoTitle || 'Assessment Session',
          Number(session.durationSeconds) || 0,
          Number(session.validGazeSeconds) || 0,
          Math.max(0, Math.round(Number(session.totalGazeSamples) || 0)),
          Math.max(0, Math.round(Number(session.interruptionCount) || 0)),
          Number(session.longestGapSeconds) || 0,
          safeJson(session.behavioralMetrics),
          JSON.stringify(Array.isArray(session.interruptions) ? session.interruptions : []),
          safeJson(sanitizedGazeSummary),
          safeJson(session.compatibilityReport),
          session.inferenceError ?? null,
          session.notes ?? null,
          safeJson(session.stateHistory),
          createdAt,
        ]
      );
      if (sessionWrite.rows.length === 0) {
        throw new Error('Assessment could not be saved for this account.');
      }
      await tx.query('UPDATE assessment_sessions SET consent_evidence = $2::jsonb WHERE id = $1',
        [sessionId, JSON.stringify(consent)]);

      // 3. Upsert normalized Signal Quality Index + quality adaptation report
      const sqi = session.sqi;
      const qr = session.qualityReport;
      await tx.query(
        `INSERT INTO session_signal_quality (
           session_id, score, r_loss, c_valid, s_stability, rating,
           fragmentation_rate_per_min, fragmentation_risk,
           quality_mode, effective_sampling_hz, declared_sampling_hz,
           interruption_threshold_s, is_balladeer_hardware_equivalent,
           original_research_sqi, webcam_adapted_sqi, adaptation_note
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8,
           $9, $10, $11,
           $12, $13,
           $14::jsonb, $15::jsonb, $16
         )
         ON CONFLICT (session_id) DO UPDATE SET
           score = EXCLUDED.score,
           rating = EXCLUDED.rating,
           quality_mode = EXCLUDED.quality_mode,
           original_research_sqi = EXCLUDED.original_research_sqi,
           webcam_adapted_sqi = EXCLUDED.webcam_adapted_sqi`,
        [
          sessionId,
          Number(sqi?.score) || 0,
          Number(sqi?.rLoss) || 0,
          Number(sqi?.cValid) || 0,
          Number(sqi?.sStability) || 0,
          sqi?.rating || 'UNRELIABLE',
          sqi?.fragmentationRatePerMin ?? null,
          sqi?.fragmentationRisk ?? null,
          qr?.mode ?? null,
          qr?.effective_sampling_hz ?? null,
          qr?.declared_sampling_hz ?? null,
          qr?.interruption_threshold_s ?? null,
          qr?.is_balladeer_hardware_equivalent ?? null,
          safeJson(qr?.original_research_sqi),
          safeJson(qr?.webcam_adapted_sqi),
          qr?.adaptation_note ?? null,
        ]
      );

      // 4. Upsert extracted features (client + authoritative Python feature_extraction.py)
      await tx.query(
        `INSERT INTO session_features (session_id, extractor_source, client_features, authoritative_features)
         VALUES ($1, $2, $3::jsonb, $4::jsonb)
         ON CONFLICT (session_id) DO UPDATE SET
           extractor_source = EXCLUDED.extractor_source,
           client_features = EXCLUDED.client_features,
           authoritative_features = EXCLUDED.authoritative_features`,
        [
          sessionId,
          session.authoritativeFeatures ? 'ml-service/feature_extraction.py' : 'client-summary',
          JSON.stringify(session.extractedFeatures || {}),
          safeJson(session.authoritativeFeatures),
        ]
      );

      // 5. Replace normalized predictions & SHAP explainability rows
      await tx.query('DELETE FROM session_predictions WHERE session_id = $1', [sessionId]);

      if (session.modelInference) {
        const primary = session.modelInference;
        await tx.query(
          `INSERT INTO session_predictions (
             id, session_id, is_primary, model_key, model_name, model_version, feature_alignment,
             score, score_type, threshold, probability_adhd, predicted_class, confidence,
             inference_source, explainer_type, explanation_note,
             shap_output_scale, shap_base_value, shap_additivity_error,
             missing_features_imputed_count, shap_top_contributions, age_adjusted_residuals
           ) VALUES (
             $1, $2, TRUE, $3, $4, $5, $6,
             $7, $8, $9, $10, $11, $12,
             $13, $14, $15,
             $16, $17, $18,
             $19, $20::jsonb, $21::jsonb
           )`,
          [
            `PRD-${crypto.randomUUID()}`,
            sessionId,
            primary.modelKey ?? null,
            primary.modelUsed || primary.modelKey || 'rf_combined',
            DEFAULT_MODEL_VERSION,
            primary.featureAlignment ?? null,
            primary.score ?? null,
            primary.scoreType ?? null,
            primary.threshold ?? null,
            Number(primary.probabilityADHD) || 0,
            primary.predictedClass || 'Control',
            Number(primary.confidence) || 0,
            primary.inferenceSource ?? 'python-ml-service',
            primary.explainerType ?? null,
            primary.explanationNote ?? null,
            primary.shapOutputScale ?? null,
            primary.shapBaseValue ?? null,
            primary.shapAdditivityError ?? null,
            primary.missingFeaturesImputedCount ?? null,
            JSON.stringify(Array.isArray(primary.shapTopContributions) ? primary.shapTopContributions : []),
            safeJson(primary.ageAdjustedResiduals),
          ]
        );

        if (primary.secondaryModel) {
          const sec = primary.secondaryModel;
          await tx.query(
            `INSERT INTO session_predictions (
               id, session_id, is_primary, model_key, model_name, model_version,
               score, score_type, threshold, probability_adhd, predicted_class, confidence,
               inference_source, benchmark_summary, strength_note,
               shap_output_scale, shap_base_value, shap_additivity_error,
               missing_features_imputed_count, shap_top_contributions
             ) VALUES (
               $1, $2, FALSE, $3, $4, $5,
               $6, $7, $8, $9, $10, $11,
               $12, $13, $14,
               $15, $16, $17,
               $18, $19::jsonb
             )`,
            [
              `PRD-${crypto.randomUUID()}`,
              sessionId,
              sec.modelKey ?? null,
              sec.modelName || sec.modelKey || 'xgb_behaviour',
              DEFAULT_MODEL_VERSION,
              sec.score ?? null,
              sec.scoreType ?? null,
              sec.threshold ?? null,
              Number(sec.probabilityADHD) || 0,
              sec.predictedClass || 'Control',
              Number(sec.confidence) || 0,
              'python-ml-service',
              sec.benchmarkSummary ?? null,
              sec.strengthNote ?? null,
              sec.shapOutputScale ?? null,
              sec.shapBaseValue ?? null,
              sec.shapAdditivityError ?? null,
              sec.missingFeaturesImputedCount ?? null,
              JSON.stringify(Array.isArray(sec.shapTopContributions) ? sec.shapTopContributions : []),
            ]
          );
        }
      }
    });

    const reloaded = await this.getAssessmentSessionById(sessionId);
    if (!reloaded) {
      throw new Error(`Failed to reload saved session ${sessionId}`);
    }
    return reloaded;
  }

  private hydrateSession(
    row: Record<string, any>,
    predictions: Record<string, any>[]
  ): AssessmentSession {
    const primaryRow = predictions.find((p) => Boolean(p.is_primary));
    const secondaryRow = predictions.find((p) => !Boolean(p.is_primary));

    let secondaryModel: SecondaryModelPrediction | undefined;
    if (secondaryRow) {
      secondaryModel = {
        modelKey: secondaryRow.model_key ?? undefined,
        modelName: secondaryRow.model_name,
        predictedClass: secondaryRow.predicted_class === 'ADHD' ? 'ADHD' : 'Control',
        probabilityADHD: Number(secondaryRow.probability_adhd),
        score: secondaryRow.score !== null && secondaryRow.score !== undefined ? Number(secondaryRow.score) : undefined,
        scoreType: secondaryRow.score_type ?? undefined,
        threshold: secondaryRow.threshold !== null && secondaryRow.threshold !== undefined ? Number(secondaryRow.threshold) : undefined,
        confidence: Number(secondaryRow.confidence),
        benchmarkSummary: secondaryRow.benchmark_summary || '',
        strengthNote: secondaryRow.strength_note || '',
        shapOutputScale: secondaryRow.shap_output_scale ?? undefined,
        shapBaseValue: secondaryRow.shap_base_value !== null && secondaryRow.shap_base_value !== undefined ? Number(secondaryRow.shap_base_value) : undefined,
        shapAdditivityError: secondaryRow.shap_additivity_error !== null && secondaryRow.shap_additivity_error !== undefined ? Number(secondaryRow.shap_additivity_error) : undefined,
        missingFeaturesImputedCount:
          secondaryRow.missing_features_imputed_count !== null && secondaryRow.missing_features_imputed_count !== undefined
            ? Number(secondaryRow.missing_features_imputed_count)
            : undefined,
        shapTopContributions: parseJsonField(secondaryRow.shap_top_contributions) ?? [],
      };
    }

    let modelInference: MLPrediction | undefined;
    if (primaryRow) {
      modelInference = {
        modelKey: primaryRow.model_key ?? undefined,
        predictedClass: primaryRow.predicted_class === 'ADHD' ? 'ADHD' : 'Control',
        confidence: Number(primaryRow.confidence),
        probabilityADHD: Number(primaryRow.probability_adhd),
        score: primaryRow.score !== null && primaryRow.score !== undefined ? Number(primaryRow.score) : undefined,
        scoreType: primaryRow.score_type ?? undefined,
        threshold: primaryRow.threshold !== null && primaryRow.threshold !== undefined ? Number(primaryRow.threshold) : undefined,
        modelUsed: primaryRow.model_name,
        featureAlignment:
          primaryRow.feature_alignment === 'Phase 1 Video Testbed (Gaze-Only Exploratory)'
            ? 'Phase 1 Video Testbed (Gaze-Only Exploratory)'
            : 'BALLADEER-Aligned (Gaze + Behaviour)',
        inferenceSource: 'python-ml-service',
        shapOutputScale: primaryRow.shap_output_scale ?? null,
        shapBaseValue: primaryRow.shap_base_value !== null && primaryRow.shap_base_value !== undefined ? Number(primaryRow.shap_base_value) : undefined,
        shapAdditivityError: primaryRow.shap_additivity_error !== null && primaryRow.shap_additivity_error !== undefined ? Number(primaryRow.shap_additivity_error) : undefined,
        explainerType: primaryRow.explainer_type ?? null,
        explanationNote: primaryRow.explanation_note ?? undefined,
        missingFeaturesImputedCount:
          primaryRow.missing_features_imputed_count !== null && primaryRow.missing_features_imputed_count !== undefined
            ? Number(primaryRow.missing_features_imputed_count)
            : undefined,
        ageAdjustedResiduals: parseJsonField(primaryRow.age_adjusted_residuals) ?? {},
        shapTopContributions: parseJsonField(primaryRow.shap_top_contributions) ?? [],
        secondaryModel,
      };
    }

    const qualityReport = row.quality_mode
      ? {
          mode: row.quality_mode,
          original_research_sqi: parseJsonField<Record<string, number>>(row.original_research_sqi) ?? {},
          webcam_adapted_sqi: parseJsonField<Record<string, number>>(row.webcam_adapted_sqi) ?? null,
          effective_sampling_hz: Number(row.effective_sampling_hz ?? 0),
          declared_sampling_hz: Number(row.declared_sampling_hz ?? 0),
          interruption_threshold_s: Number(row.interruption_threshold_s ?? 0.1),
          is_balladeer_hardware_equivalent: Boolean(row.is_balladeer_hardware_equivalent),
          adaptation_note: row.adaptation_note || '',
        }
      : undefined;

    return {
      id: row.id,
      participantId: row.participant_pseudonym,
      participantAge: Number(row.age_years),
      participantGender: row.gender === 'F' ? 'F' : 'M',
      clinicalGroup: row.clinical_group,
      status: row.status,
      taskProtocol: row.task_protocol ?? undefined,
      evidenceCategory: row.evidence_category ?? undefined,
      compatibilityReport: parseJsonField(row.compatibility_report),
      qualityReport,
      authoritativeFeatures: parseJsonField(row.authoritative_features),
      videoId: row.video_id,
      videoTitle: row.video_title,
      createdAt: new Date(row.created_at).toISOString(),
      durationSeconds: Number(row.duration_seconds),
      validGazeSeconds: Number(row.valid_gaze_seconds),
      totalGazeSamples: Number(row.total_gaze_samples),
      interruptionCount: Number(row.interruption_count),
      longestGapSeconds: Number(row.longest_gap_seconds),
      sqi: {
        score: Number(row.sqi_score ?? 0),
        rLoss: Number(row.r_loss ?? 0),
        cValid: Number(row.c_valid ?? 0),
        sStability: Number(row.s_stability ?? 0),
        rating: row.sqi_rating || 'UNRELIABLE',
        fragmentationRatePerMin:
          row.fragmentation_rate_per_min !== null && row.fragmentation_rate_per_min !== undefined
            ? Number(row.fragmentation_rate_per_min)
            : undefined,
        fragmentationRisk: row.fragmentation_risk ?? undefined,
      },
      extractedFeatures: parseJsonField(row.client_features) ?? ({} as any),
      behavioralMetrics: parseJsonField(row.behavioral_metrics),
      modelInference,
      inferenceError: row.inference_error ?? undefined,
      interruptions: parseJsonField(row.interruptions) ?? [],
      gazePointsSummary: parseJsonField(row.gaze_points_summary),
      notes: row.notes ?? undefined,
      createdByRole: row.created_by_role as UserRole,
      createdByName: row.created_by_name ?? undefined,
      stateHistory: parseJsonField(row.state_history),
    };
  }

  async listAssessmentSessions(): Promise<AssessmentSession[]> {
    const res = await this.db.query(
      `SELECT
         s.*,
         p.age_years, p.gender, p.clinical_group,
         q.score AS sqi_score, q.r_loss, q.c_valid, q.s_stability, q.rating AS sqi_rating,
         q.fragmentation_rate_per_min, q.fragmentation_risk, q.quality_mode,
         q.effective_sampling_hz, q.declared_sampling_hz, q.interruption_threshold_s,
         q.is_balladeer_hardware_equivalent, q.original_research_sqi, q.webcam_adapted_sqi,
         q.adaptation_note,
         f.client_features, f.authoritative_features
       FROM assessment_sessions s
       INNER JOIN participants p ON p.pseudonym = s.participant_pseudonym
       LEFT JOIN session_signal_quality q ON q.session_id = s.id
       LEFT JOIN session_features f ON f.session_id = s.id
       ORDER BY s.created_at DESC`
    );

    if (res.rows.length === 0) return [];

    const predRes = await this.db.query(
      `SELECT * FROM session_predictions ORDER BY is_primary DESC, created_at ASC`
    );
    const predsBySession = new Map<string, Record<string, any>[]>();
    for (const p of predRes.rows) {
      const list = predsBySession.get(p.session_id) ?? [];
      list.push(p);
      predsBySession.set(p.session_id, list);
    }

    return res.rows.map((row) => this.hydrateSession(row, predsBySession.get(row.id) ?? []));
  }

  async getAssessmentSessionById(id: string): Promise<AssessmentSession | null> {
    const res = await this.db.query(
      `SELECT
         s.*,
         p.age_years, p.gender, p.clinical_group,
         q.score AS sqi_score, q.r_loss, q.c_valid, q.s_stability, q.rating AS sqi_rating,
         q.fragmentation_rate_per_min, q.fragmentation_risk, q.quality_mode,
         q.effective_sampling_hz, q.declared_sampling_hz, q.interruption_threshold_s,
         q.is_balladeer_hardware_equivalent, q.original_research_sqi, q.webcam_adapted_sqi,
         q.adaptation_note,
         f.client_features, f.authoritative_features
       FROM assessment_sessions s
       INNER JOIN participants p ON p.pseudonym = s.participant_pseudonym
       LEFT JOIN session_signal_quality q ON q.session_id = s.id
       LEFT JOIN session_features f ON f.session_id = s.id
       WHERE s.id = $1
       LIMIT 1`,
      [id]
    );
    const row = res.rows[0];
    if (!row) return null;

    const predRes = await this.db.query(
      `SELECT * FROM session_predictions WHERE session_id = $1 ORDER BY is_primary DESC, created_at ASC`,
      [id]
    );
    return this.hydrateSession(row, predRes.rows);
  }

  async updateSessionNotes(id: string, notes: string): Promise<AssessmentSession | null> {
    const res = await this.db.query(
      `UPDATE assessment_sessions SET notes = $2 WHERE id = $1 RETURNING id`,
      [id, notes]
    );
    if (res.rows.length === 0) return null;
    return this.getAssessmentSessionById(id);
  }

  async deleteAssessmentSession(id: string): Promise<boolean> {
    const res = await this.db.query(
      `DELETE FROM assessment_sessions WHERE id = $1 RETURNING id`,
      [id]
    );
    return res.rows.length > 0;
  }

  // ---------------------------------------------------------------------------
  // Audit Events & Governance Policies
  // ---------------------------------------------------------------------------

  async recordAuditEvent(input: {
    actorUserId?: string | null;
    actorRole: string;
    actorName?: string | null;
    action: string;
    resourceType?: string | null;
    resourceId?: string | null;
    detail: string;
  }): Promise<AuditLogEntry> {
    const id = `AUD-${crypto.randomUUID().slice(0, 12).toUpperCase()}`;
    const res = await this.db.query(
      `INSERT INTO audit_events (id, actor_user_id, actor_role, actor_name, action, resource_type, resource_id, detail)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, actor_role, actor_name, action, detail, created_at`,
      [
        id,
        input.actorUserId ?? null,
        input.actorRole,
        input.actorName ?? null,
        input.action.slice(0, 80),
        input.resourceType ?? null,
        input.resourceId ?? null,
        input.detail.slice(0, 500),
      ]
    );
    const row = res.rows[0];
    return {
      id: row.id,
      timestamp: new Date(row.created_at).toISOString(),
      role: row.actor_role as UserRole,
      actorName: row.actor_name ?? undefined,
      action: row.action,
      detail: row.detail,
    };
  }

  async listAuditEvents(limit = 100): Promise<AuditLogEntry[]> {
    const clamped = Math.max(1, Math.min(limit, 500));
    const res = await this.db.query(
      `SELECT id, actor_role, actor_name, action, detail, created_at
       FROM audit_events
       ORDER BY created_at DESC
       LIMIT $1`,
      [clamped]
    );
    return res.rows.map((row) => ({
      id: row.id,
      timestamp: new Date(row.created_at).toISOString(),
      role: row.actor_role as UserRole,
      actorName: row.actor_name ?? undefined,
      action: row.action,
      detail: row.detail,
    }));
  }

  async getPolicy<T>(key: string, fallback: T): Promise<T> {
    const res = await this.db.query<{ value_json: unknown }>(
      'SELECT value_json FROM app_policies WHERE key = $1 LIMIT 1',
      [key]
    );
    if (res.rows.length === 0) return fallback;
    const parsed = parseJsonField<T>(res.rows[0].value_json);
    return parsed !== undefined ? parsed : fallback;
  }

  async setPolicy(key: string, value: unknown, updatedByUserId: string): Promise<void> {
    await this.db.query(
      `INSERT INTO app_policies (key, value_json, updated_by_user_id, updated_at)
       VALUES ($1, $2::jsonb, $3, NOW())
       ON CONFLICT (key) DO UPDATE SET
         value_json = EXCLUDED.value_json,
         updated_by_user_id = EXCLUDED.updated_by_user_id,
         updated_at = NOW()`,
      [key, JSON.stringify(value), updatedByUserId]
    );
  }
}
