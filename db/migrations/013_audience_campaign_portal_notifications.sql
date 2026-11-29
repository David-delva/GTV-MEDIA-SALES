-- Migration 013: audience intelligence, campaign execution, customer portal and notifications.
-- Additive-only migration. Existing data is retained.

ALTER TABLE audience_dataset
  ADD COLUMN IF NOT EXISTS import_batch_id UUID,
  ADD COLUMN IF NOT EXISTS dataset_version INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS audience_import_batch (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  file_name VARCHAR(255) NOT NULL,
  file_sha256 CHAR(64) NOT NULL,
  source VARCHAR(100) NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PREVIEW'
    CHECK (status IN ('PREVIEW','ACTIVATED','REJECTED')),
  rows_total INTEGER NOT NULL DEFAULT 0,
  rows_ok INTEGER NOT NULL DEFAULT 0,
  rows_error INTEGER NOT NULL DEFAULT 0,
  staged_rows JSONB NOT NULL DEFAULT '[]'::jsonb,
  error_report JSONB NOT NULL DEFAULT '[]'::jsonb,
  uploaded_by UUID NOT NULL REFERENCES "user"(id),
  activated_by UUID REFERENCES "user"(id),
  activated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (period_end > period_start)
);
ALTER TABLE audience_dataset
  ADD CONSTRAINT fk_audience_import_batch
  FOREIGN KEY (import_batch_id) REFERENCES audience_import_batch(id);
CREATE INDEX IF NOT EXISTS idx_audience_import_history ON audience_import_batch(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audience_version_lookup
  ON audience_dataset(format_id,daypart,channel,target_segment,period_end DESC,imported_at DESC);

CREATE TABLE IF NOT EXISTS campaign (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_request_id UUID NOT NULL UNIQUE REFERENCES quote_request(id),
  quote_id UUID NOT NULL UNIQUE REFERENCES quote(id),
  advertiser_id UUID NOT NULL REFERENCES advertiser(id),
  title VARCHAR(200) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PLANNED'
    CHECK (status IN ('PLANNED','IN_PROGRESS','COMPLETED','CANCELLED')),
  start_date DATE,
  end_date DATE,
  planned_budget_ht NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (planned_budget_ht >= 0),
  billed_budget_ht NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (billed_budget_ht >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
);
CREATE TABLE IF NOT EXISTS campaign_placement (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES campaign(id) ON DELETE CASCADE,
  quote_line_id UUID REFERENCES quote_line(id),
  format_id UUID REFERENCES format(id),
  label VARCHAR(200) NOT NULL,
  channel VARCHAR(50) NOT NULL,
  daypart VARCHAR(20) NOT NULL,
  planned_insertions INTEGER NOT NULL DEFAULT 0 CHECK (planned_insertions >= 0),
  actual_insertions INTEGER NOT NULL DEFAULT 0 CHECK (actual_insertions >= 0),
  estimated_grp NUMERIC(8,3),
  actual_grp NUMERIC(8,3),
  estimated_reach_pct NUMERIC(6,3),
  actual_reach_pct NUMERIC(6,3),
  target_audience INTEGER CHECK (target_audience IS NULL OR target_audience >= 0),
  reached_audience INTEGER CHECK (reached_audience IS NULL OR reached_audience >= 0),
  scheduled_start DATE,
  scheduled_end DATE,
  notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (actual_reach_pct IS NULL OR actual_reach_pct BETWEEN 0 AND 100),
  CHECK (estimated_reach_pct IS NULL OR estimated_reach_pct BETWEEN 0 AND 100),
  CHECK (scheduled_end IS NULL OR scheduled_start IS NULL OR scheduled_end >= scheduled_start)
);
CREATE INDEX IF NOT EXISTS idx_campaign_status_dates ON campaign(status,start_date,end_date);
CREATE INDEX IF NOT EXISTS idx_campaign_placement_campaign ON campaign_placement(campaign_id);

CREATE OR REPLACE FUNCTION create_campaign_for_accepted_quote()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE request_row RECORD; created_campaign UUID; start_day DATE; end_day DATE;
BEGIN
  IF NEW.status='ACCEPTED' AND OLD.status IS DISTINCT FROM 'ACCEPTED' THEN
    SELECT qr.id,qr.advertiser_id,qr.reference,qr.objective,qr.campaign_brief
      INTO request_row FROM quote_request qr WHERE qr.id=NEW.quote_request_id;
    start_day:=NULLIF(request_row.campaign_brief->>'periodStart','')::date;
    end_day:=NULLIF(request_row.campaign_brief->>'periodEnd','')::date;

    INSERT INTO campaign(quote_request_id,quote_id,advertiser_id,title,status,start_date,end_date,planned_budget_ht)
    VALUES(NEW.quote_request_id,NEW.id,request_row.advertiser_id,
      COALESCE(NULLIF(request_row.objective,''),'Campagne') || ' · ' || request_row.reference,
      'PLANNED',start_day,end_day,NEW.total_ht)
    ON CONFLICT(quote_request_id) DO NOTHING
    RETURNING id INTO created_campaign;

    IF created_campaign IS NOT NULL THEN
      INSERT INTO campaign_placement(
        campaign_id,quote_line_id,format_id,label,channel,daypart,planned_insertions,
        estimated_grp,estimated_reach_pct,scheduled_start,scheduled_end
      )
      SELECT created_campaign,ql.id,ql.format_id,ql.label,
        COALESCE(plan.item->>'channel','TV'),COALESCE(plan.item->>'daypart','DAY'),
        ql.quantity,a.grp,a.reach_pct,start_day,end_day
      FROM quote_line ql
      LEFT JOIN LATERAL (
        SELECT value AS item FROM jsonb_array_elements(
          (SELECT COALESCE(qr.plan_snapshot,'[]'::jsonb) FROM quote_request qr WHERE qr.id=NEW.quote_request_id)
        ) WITH ORDINALITY AS p(value,ordinality)
        WHERE p.ordinality=ql.sort_order+1 LIMIT 1
      ) plan ON TRUE
      LEFT JOIN LATERAL (
        SELECT aud.grp,aud.reach_pct FROM audience_dataset aud
        WHERE aud.format_id=ql.format_id
          AND aud.daypart=COALESCE(plan.item->>'daypart','DAY')
          AND aud.channel=COALESCE(plan.item->>'channel','TV')
          AND aud.target_segment=COALESCE(request_row.campaign_brief->>'targetSegment','')
        ORDER BY aud.period_end DESC,aud.imported_at DESC LIMIT 1
      ) a ON TRUE
      WHERE ql.quote_id=NEW.id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_create_campaign_for_accepted_quote ON quote;
CREATE TRIGGER trg_create_campaign_for_accepted_quote
AFTER UPDATE OF status ON quote FOR EACH ROW EXECUTE FUNCTION create_campaign_for_accepted_quote();

-- Populate campaign placements for accepted quotes already present when the migration runs.
INSERT INTO campaign_placement(campaign_id,quote_line_id,format_id,label,channel,daypart,planned_insertions)
SELECT c.id,ql.id,ql.format_id,ql.label,COALESCE(plan.item->>'channel','TV'),
       COALESCE(plan.item->>'daypart','DAY'),ql.quantity
FROM campaign c JOIN quote_line ql ON ql.quote_id=c.quote_id
LEFT JOIN LATERAL (
  SELECT value AS item FROM jsonb_array_elements(
    (SELECT COALESCE(qr.plan_snapshot,'[]'::jsonb) FROM quote_request qr WHERE qr.id=c.quote_request_id)
  ) WITH ORDINALITY AS p(value,ordinality)
  WHERE p.ordinality=ql.sort_order+1 LIMIT 1
) plan ON TRUE
ON CONFLICT DO NOTHING;

CREATE SEQUENCE IF NOT EXISTS sales_invoice_number_seq START WITH 1;
CREATE TABLE IF NOT EXISTS sales_invoice (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number VARCHAR(40) NOT NULL UNIQUE,
  quote_id UUID NOT NULL UNIQUE REFERENCES quote(id),
  quote_request_id UUID NOT NULL REFERENCES quote_request(id),
  advertiser_id UUID NOT NULL REFERENCES advertiser(id),
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT','ISSUED','PARTIAL','PAID','OVERDUE','CANCELLED')),
  amount_ht NUMERIC(14,2) NOT NULL CHECK (amount_ht >= 0),
  tva_rate NUMERIC(5,2) NOT NULL CHECK (tva_rate >= 0),
  amount_ttc NUMERIC(14,2) NOT NULL CHECK (amount_ttc >= 0),
  issued_at TIMESTAMPTZ,
  due_date DATE,
  created_by UUID REFERENCES "user"(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS invoice_payment (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id UUID NOT NULL REFERENCES sales_invoice(id) ON DELETE CASCADE,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  method VARCHAR(30) NOT NULL CHECK (method IN ('BANK_TRANSFER','CASH','MOBILE_MONEY','CHECK','OTHER')),
  reference VARCHAR(120),
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  received_by UUID NOT NULL REFERENCES "user"(id),
  notes VARCHAR(1000)
);
CREATE INDEX IF NOT EXISTS idx_invoice_advertiser ON sales_invoice(advertiser_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_invoice_payment_invoice ON invoice_payment(invoice_id,paid_at DESC);

CREATE TABLE IF NOT EXISTS client_portal_otp (
  id UUID PRIMARY KEY,
  email VARCHAR(150) NOT NULL,
  code_hash CHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_client_portal_otp_email ON client_portal_otp(lower(email),created_at DESC);
CREATE TABLE IF NOT EXISTS client_portal_session (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash CHAR(64) NOT NULL UNIQUE,
  email VARCHAR(150) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_client_portal_session_email ON client_portal_session(lower(email),expires_at DESC);

ALTER TABLE notification
  ADD COLUMN IF NOT EXISTS recipient_user_id UUID REFERENCES "user"(id),
  ADD COLUMN IF NOT EXISTS title VARCHAR(180),
  ADD COLUMN IF NOT EXISTS body TEXT,
  ADD COLUMN IF NOT EXISTS event_code VARCHAR(60),
  ADD COLUMN IF NOT EXISTS dedupe_key VARCHAR(180),
  ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS attempts SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ;
ALTER TABLE notification DROP CONSTRAINT IF EXISTS notification_channel_check;
ALTER TABLE notification ADD CONSTRAINT notification_channel_check
  CHECK (channel IN ('email','internal','sms','whatsapp'));
ALTER TABLE notification DROP CONSTRAINT IF EXISTS notification_status_check;
ALTER TABLE notification ADD CONSTRAINT notification_status_check
  CHECK (status IN ('PENDING','SENDING','SENT','FAILED','CANCELLED'));
CREATE UNIQUE INDEX IF NOT EXISTS uq_notification_dedupe
  ON notification(dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notification_user_inbox
  ON notification(recipient_user_id,created_at DESC) WHERE channel='internal';
CREATE INDEX IF NOT EXISTS idx_notification_outbox
  ON notification(created_at) WHERE channel='email' AND status='PENDING';

INSERT INTO campaign(quote_request_id,quote_id,advertiser_id,title,status,planned_budget_ht)
SELECT qr.id,q.id,qr.advertiser_id,COALESCE(NULLIF(qr.objective,''),'Campagne') || ' · ' || qr.reference,
       'PLANNED',q.total_ht
FROM quote q JOIN quote_request qr ON qr.id=q.quote_request_id
WHERE q.status='ACCEPTED'
ON CONFLICT DO NOTHING;

-- Backfill placements for campaigns created from quotes accepted before this migration.
-- The NOT EXISTS guard keeps the statement safe if an operator reruns this section.
INSERT INTO campaign_placement(
  campaign_id,quote_line_id,format_id,label,channel,daypart,planned_insertions,
  estimated_grp,estimated_reach_pct,scheduled_start,scheduled_end
)
SELECT c.id,ql.id,ql.format_id,ql.label,
       COALESCE(plan.item->>'channel','TV'),COALESCE(plan.item->>'daypart','DAY'),
       ql.quantity,a.grp,a.reach_pct,
       c.start_date,c.end_date
FROM campaign c
JOIN quote_line ql ON ql.quote_id=c.quote_id
LEFT JOIN LATERAL (
  SELECT value AS item FROM jsonb_array_elements(
    (SELECT COALESCE(qr.plan_snapshot,'[]'::jsonb) FROM quote_request qr WHERE qr.id=c.quote_request_id)
  ) WITH ORDINALITY AS p(value,ordinality)
  WHERE p.ordinality=ql.sort_order+1 LIMIT 1
) plan ON TRUE
LEFT JOIN LATERAL (
  SELECT aud.grp,aud.reach_pct FROM audience_dataset aud
  WHERE aud.format_id=ql.format_id
    AND aud.daypart=COALESCE(plan.item->>'daypart','DAY')
    AND aud.channel=COALESCE(plan.item->>'channel','TV')
  ORDER BY aud.period_end DESC,aud.imported_at DESC LIMIT 1
) a ON TRUE
WHERE NOT EXISTS (
  SELECT 1 FROM campaign_placement existing
  WHERE existing.campaign_id=c.id AND existing.quote_line_id=ql.id
);
