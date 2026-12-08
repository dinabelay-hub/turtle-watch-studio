-- Turtle-Watch Studio · Stage 5 Production PostgreSQL Schema
-- Migration 001: Users, Auth Sessions, Pseudonymized Participants, Consented Assessment Sessions,
-- Normalized Signal Quality, Extracted Features, Model Predictions & SHAP, Audit Events, Policies.
--
-- Privacy design:
-- - Zero direct personal identifiers (no legal names, DOB, emails, phone numbers, or addresses for participants).
-- - Zero raw webcam video frames or biometric media stored in the database.
-- - Guest assessment runs are strictly non-persistent and never written to these tables.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'researcher')),
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ip_hash TEXT,
  user_agent TEXT
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user_id ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires_at ON auth_sessions(expires_at);

CREATE TABLE IF NOT EXISTS participants (
  pseudonym TEXT PRIMARY KEY,
  age_years DOUBLE PRECISION NOT NULL CHECK (age_years > 0 AND age_years <= 120),
  gender TEXT NOT NULL CHECK (gender IN ('M', 'F')),
  clinical_group TEXT NOT NULL DEFAULT 'Unknown' CHECK (clinical_group IN ('ADHD', 'Control', 'Unknown')),
  consented BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS assessment_sessions (
  id TEXT PRIMARY KEY,
  participant_pseudonym TEXT NOT NULL REFERENCES participants(pseudonym) ON DELETE RESTRICT,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_by_role TEXT NOT NULL,
  created_by_name TEXT,
  status TEXT NOT NULL,
  task_protocol TEXT,
  evidence_category TEXT,
  video_id TEXT NOT NULL,
  video_title TEXT NOT NULL,
  duration_seconds DOUBLE PRECISION NOT NULL,
  valid_gaze_seconds DOUBLE PRECISION NOT NULL,
  total_gaze_samples INTEGER NOT NULL,
  interruption_count INTEGER NOT NULL,
  longest_gap_seconds DOUBLE PRECISION NOT NULL,
  behavioral_metrics JSONB,
  interruptions JSONB NOT NULL DEFAULT '[]'::jsonb,
  gaze_points_summary JSONB,
  compatibility_report JSONB,
  inference_error TEXT,
  notes TEXT,
  state_history JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_assessment_sessions_created_at ON assessment_sessions(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_assessment_sessions_participant ON assessment_sessions(participant_pseudonym);

CREATE TABLE IF NOT EXISTS session_signal_quality (
  session_id TEXT PRIMARY KEY REFERENCES assessment_sessions(id) ON DELETE CASCADE,
  score DOUBLE PRECISION NOT NULL,
  r_loss DOUBLE PRECISION NOT NULL,
  c_valid DOUBLE PRECISION NOT NULL,
  s_stability DOUBLE PRECISION NOT NULL,
  rating TEXT NOT NULL,
  fragmentation_rate_per_min DOUBLE PRECISION,
  fragmentation_risk TEXT,
  quality_mode TEXT,
  effective_sampling_hz DOUBLE PRECISION,
  declared_sampling_hz DOUBLE PRECISION,
  interruption_threshold_s DOUBLE PRECISION,
  is_balladeer_hardware_equivalent BOOLEAN,
  original_research_sqi JSONB,
  webcam_adapted_sqi JSONB,
  adaptation_note TEXT
);

CREATE TABLE IF NOT EXISTS session_features (
  session_id TEXT PRIMARY KEY REFERENCES assessment_sessions(id) ON DELETE CASCADE,
  extractor_source TEXT NOT NULL,
  client_features JSONB NOT NULL,
  authoritative_features JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS session_predictions (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES assessment_sessions(id) ON DELETE CASCADE,
  is_primary BOOLEAN NOT NULL DEFAULT TRUE,
  model_key TEXT,
  model_name TEXT NOT NULL,
  model_version TEXT NOT NULL,
  feature_alignment TEXT,
  score DOUBLE PRECISION,
  score_type TEXT,
  threshold DOUBLE PRECISION,
  probability_adhd DOUBLE PRECISION NOT NULL,
  predicted_class TEXT NOT NULL,
  confidence DOUBLE PRECISION NOT NULL,
  inference_source TEXT,
  explainer_type TEXT,
  explanation_note TEXT,
  benchmark_summary TEXT,
  strength_note TEXT,
  shap_output_scale TEXT,
  shap_base_value DOUBLE PRECISION,
  shap_additivity_error DOUBLE PRECISION,
  missing_features_imputed_count INTEGER,
  shap_top_contributions JSONB NOT NULL DEFAULT '[]'::jsonb,
  age_adjusted_residuals JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_session_predictions_session_id ON session_predictions(session_id);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL,
  actor_name TEXT,
  action TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  detail TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_events_created_at ON audit_events(created_at DESC);

CREATE TABLE IF NOT EXISTS app_policies (
  key TEXT PRIMARY KEY,
  value_json JSONB NOT NULL,
  updated_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
