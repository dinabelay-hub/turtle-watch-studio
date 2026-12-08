ALTER TABLE users ADD COLUMN privacy_notice_acknowledged_at TIMESTAMPTZ;
ALTER TABLE participants ALTER COLUMN consented SET DEFAULT FALSE;

CREATE TABLE research_consent (
  pseudonym TEXT NOT NULL,
  approval_ref TEXT NOT NULL,
  consent_kind TEXT NOT NULL CHECK (consent_kind IN ('adult', 'guardian')),
  receipt_ref TEXT NOT NULL,
  verified_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (pseudonym, approval_ref)
);

ALTER TABLE assessment_sessions ADD COLUMN consent_evidence JSONB;
