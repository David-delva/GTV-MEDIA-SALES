-- Email-first visitor verification and explicit opt-in for reusable visitor profiles.
-- Existing contacts remain discoverable as legacy profiles; new one-off contacts
-- are excluded unless the visitor explicitly opts in.
ALTER TABLE contact
  ADD COLUMN IF NOT EXISTS is_visitor_profile BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS idx_contact_verified_visitor_profile_email
  ON contact (lower(email), created_at DESC)
  WHERE is_visitor_profile = TRUE AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS visitor_email_challenge (
  id UUID PRIMARY KEY,
  email VARCHAR(150) NOT NULL,
  code_hash CHAR(64) NOT NULL,
  ip_hash CHAR(64) NOT NULL,
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  verified_token_hash CHAR(64),
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_visitor_email_challenge_rate_limit
  ON visitor_email_challenge (created_at DESC, email, ip_hash);
CREATE INDEX IF NOT EXISTS idx_visitor_email_challenge_expiry
  ON visitor_email_challenge (expires_at)
  WHERE consumed_at IS NULL;
