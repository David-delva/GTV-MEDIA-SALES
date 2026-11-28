BEGIN;

CREATE TABLE ad_inventory_slot (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rate_card_line_id UUID NOT NULL REFERENCES rate_card_line(id),
  program_id UUID REFERENCES program(id),
  slot_id UUID REFERENCES slot(id),
  service_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 10000),
  status VARCHAR(10) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
  notes VARCHAR(500),
  created_by UUID NOT NULL REFERENCES "user"(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_ad_inventory_time CHECK (end_time > start_time),
  CONSTRAINT chk_ad_inventory_slot_program CHECK (slot_id IS NULL OR program_id IS NOT NULL)
);

CREATE UNIQUE INDEX uq_ad_inventory_line_date_start
  ON ad_inventory_slot (rate_card_line_id, service_date, start_time);
CREATE INDEX idx_ad_inventory_date_status
  ON ad_inventory_slot (service_date, status, start_time);

CREATE TABLE ad_inventory_reservation (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inventory_slot_id UUID NOT NULL REFERENCES ad_inventory_slot(id),
  quote_request_id UUID NOT NULL REFERENCES quote_request(id),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 10000),
  status VARCHAR(12) NOT NULL DEFAULT 'HELD'
    CHECK (status IN ('HELD', 'CONFIRMED', 'RELEASED', 'EXPIRED')),
  expires_at TIMESTAMPTZ,
  notes VARCHAR(500),
  created_by UUID NOT NULL REFERENCES "user"(id),
  updated_by UUID REFERENCES "user"(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_ad_inventory_hold_expiry CHECK (status <> 'HELD' OR expires_at IS NOT NULL)
);

CREATE UNIQUE INDEX uq_ad_inventory_active_request
  ON ad_inventory_reservation (inventory_slot_id, quote_request_id)
  WHERE status IN ('HELD', 'CONFIRMED');
CREATE INDEX idx_ad_inventory_reservation_slot_status
  ON ad_inventory_reservation (inventory_slot_id, status, expires_at);
CREATE INDEX idx_ad_inventory_reservation_request
  ON ad_inventory_reservation (quote_request_id, status);

COMMIT;
