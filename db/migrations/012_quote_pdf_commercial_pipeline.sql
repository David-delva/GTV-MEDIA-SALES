-- Quote document lifecycle and commercial pipeline.
-- Existing visitor requests are the lead records; no duplicate CRM lead table is introduced.

CREATE SEQUENCE IF NOT EXISTS quote_number_seq START WITH 1 INCREMENT BY 1;

ALTER TABLE quote
  ADD COLUMN IF NOT EXISTS quote_number VARCHAR(40),
  ADD COLUMN IF NOT EXISTS currency CHAR(3) NOT NULL DEFAULT 'XAF',
  ADD COLUMN IF NOT EXISTS valid_until DATE,
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES "user"(id),
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS sent_by UUID REFERENCES "user"(id),
  ADD COLUMN IF NOT EXISTS pdf_sha256 CHAR(64);

CREATE UNIQUE INDEX IF NOT EXISTS uq_quote_number
  ON quote (quote_number) WHERE quote_number IS NOT NULL;

ALTER TABLE quote DROP CONSTRAINT IF EXISTS quote_status_check;
ALTER TABLE quote ADD CONSTRAINT quote_status_check
  CHECK (status IN ('DRAFT','APPROVED','SENT','ACCEPTED','REFUSED','EXPIRED'));

ALTER TABLE quote_request DROP CONSTRAINT IF EXISTS quote_request_status_check;
ALTER TABLE quote_request ADD CONSTRAINT quote_request_status_check
  CHECK (status IN (
    'BROUILLON','SOUMISE','ACCUSE_RECU','EN_QUALIFICATION',
    'EN_ATTENTE_CLIENT','DEVIS_EN_PREPARATION','DEVIS_ENVOYE',
    'AJUSTEMENT_DEMANDE','NEGOCIATION','ACCEPTE','REFUSE','EXPIRE','CLOS'
  ));

ALTER TABLE quote_request
  ADD COLUMN IF NOT EXISTS next_follow_up_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ;

UPDATE quote_request
SET sla_due_at = submitted_at + INTERVAL '24 hours'
WHERE sla_due_at IS NULL AND submitted_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS quote_request_activity (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_request_id UUID NOT NULL REFERENCES quote_request(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES "user"(id),
  activity_type VARCHAR(30) NOT NULL CHECK (
    activity_type IN ('STATUS_CHANGED','ASSIGNED','NOTE','QUOTE_CREATED','QUOTE_APPROVED','QUOTE_SENT','CLIENT_DECISION','FOLLOW_UP_CREATED')
  ),
  from_status VARCHAR(30),
  to_status VARCHAR(30),
  note VARCHAR(2000),
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quote_activity_timeline
  ON quote_request_activity (quote_request_id, created_at DESC);

CREATE TABLE IF NOT EXISTS quote_request_follow_up (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_request_id UUID NOT NULL REFERENCES quote_request(id) ON DELETE CASCADE,
  assigned_to UUID REFERENCES "user"(id),
  created_by UUID REFERENCES "user"(id),
  note VARCHAR(1000) NOT NULL,
  due_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  is_automatic BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quote_follow_up_open_due
  ON quote_request_follow_up (due_at, assigned_to)
  WHERE completed_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_quote_auto_follow_up_per_request
  ON quote_request_follow_up (quote_request_id)
  WHERE is_automatic = TRUE;

CREATE INDEX IF NOT EXISTS idx_quote_request_assigned_pipeline
  ON quote_request (assigned_to, status, submitted_at DESC)
  WHERE deleted_at IS NULL;

-- Existing leads without a first response get an SLA deadline.
UPDATE quote_request
SET sla_due_at = COALESCE(sla_due_at, submitted_at + INTERVAL '24 hours')
WHERE deleted_at IS NULL AND submitted_at IS NOT NULL;


-- Monthly objectives for the commercial team (won opportunities and accepted HT).
CREATE TABLE IF NOT EXISTS commercial_monthly_target (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  month_start DATE NOT NULL CHECK (EXTRACT(DAY FROM month_start) = 1),
  target_won_count INTEGER NOT NULL DEFAULT 0 CHECK (target_won_count >= 0),
  target_amount_ht NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (target_amount_ht >= 0),
  updated_by UUID REFERENCES "user"(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, month_start)
);

CREATE INDEX IF NOT EXISTS idx_commercial_target_month
  ON commercial_monthly_target (month_start, user_id);
