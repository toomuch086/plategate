-- PlateGate initial schema. Money is stored in integer minor units.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username      text NOT NULL UNIQUE,
  display_name  text NOT NULL DEFAULT '',
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('admin', 'operator')),
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE settings (
  id                   int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  car_park_name        text NOT NULL DEFAULT 'PlateGate Car Park',
  currency             text NOT NULL DEFAULT '£',
  hourly_rate_cents    int  NOT NULL DEFAULT 250 CHECK (hourly_rate_cents >= 0),
  grace_minutes        int  NOT NULL DEFAULT 10 CHECK (grace_minutes >= 0),
  daily_cap_cents      int  NOT NULL DEFAULT 1500 CHECK (daily_cap_cents >= 0),
  billing_mode         text NOT NULL DEFAULT 'per_started_hour' CHECK (billing_mode IN ('per_started_hour', 'per_minute')),
  max_stay_minutes     int  NOT NULL DEFAULT 0 CHECK (max_stay_minutes >= 0),
  exit_window_minutes  int  NOT NULL DEFAULT 15 CHECK (exit_window_minutes >= 0),
  dedupe_seconds       int  NOT NULL DEFAULT 30 CHECK (dedupe_seconds >= 0),
  min_confidence       int  NOT NULL DEFAULT 80 CHECK (min_confidence BETWEEN 0 AND 100),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
INSERT INTO settings (id) VALUES (1);

CREATE TABLE gates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL UNIQUE,
  staff_only  boolean NOT NULL DEFAULT false,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cameras (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gate_id       uuid NOT NULL REFERENCES gates(id) ON DELETE CASCADE,
  name          text NOT NULL,
  direction     text NOT NULL CHECK (direction IN ('entry', 'exit')),
  key_hash      text NOT NULL UNIQUE,
  key_hint      text NOT NULL,
  active        boolean NOT NULL DEFAULT true,
  last_seen_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cameras_gate_idx ON cameras(gate_id);

CREATE TABLE staff_vehicles (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plate_key     text NOT NULL UNIQUE,
  plate         text NOT NULL,
  owner_name    text NOT NULL,
  department    text NOT NULL DEFAULT '',
  valid_until   date,
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE parking_sessions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plate_key      text NOT NULL,
  plate          text NOT NULL,
  is_staff       boolean NOT NULL,
  status         text NOT NULL CHECK (status IN ('open', 'awaiting_payment', 'closed', 'void')),
  entry_at       timestamptz NOT NULL,
  entry_gate_id  uuid REFERENCES gates(id) ON DELETE SET NULL,
  exit_at        timestamptz,
  exit_gate_id   uuid REFERENCES gates(id) ON DELETE SET NULL,
  fee_cents      int NOT NULL DEFAULT 0,
  paid_cents     int NOT NULL DEFAULT 0,
  paid_at        timestamptz,
  note           text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now()
);
-- A plate can only have one session inside the car park at a time.
CREATE UNIQUE INDEX parking_sessions_one_inside ON parking_sessions(plate_key) WHERE status IN ('open', 'awaiting_payment');
CREATE INDEX parking_sessions_entry_idx ON parking_sessions(entry_at DESC);
CREATE INDEX parking_sessions_plate_idx ON parking_sessions(plate_key);

CREATE TABLE plate_reads (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  camera_id    uuid REFERENCES cameras(id) ON DELETE SET NULL,
  gate_id      uuid REFERENCES gates(id) ON DELETE SET NULL,
  direction    text NOT NULL CHECK (direction IN ('entry', 'exit')),
  plate        text NOT NULL,
  plate_key    text NOT NULL,
  confidence   numeric(5,2),
  image_url    text,
  read_at      timestamptz NOT NULL,
  decision     text NOT NULL,
  action       text NOT NULL CHECK (action IN ('open', 'hold')),
  -- 'pending' reads wait for an operator; 'auto' and 'resolved' need nothing more.
  review       text NOT NULL DEFAULT 'auto' CHECK (review IN ('auto', 'pending', 'resolved')),
  resolved_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  resolution   text,
  session_id   uuid REFERENCES parking_sessions(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX plate_reads_recent_idx ON plate_reads(read_at DESC);
CREATE INDEX plate_reads_pending_idx ON plate_reads(review) WHERE review = 'pending';
CREATE INDEX plate_reads_dedupe_idx ON plate_reads(camera_id, plate_key, read_at DESC);

CREATE TABLE payments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id   uuid NOT NULL REFERENCES parking_sessions(id) ON DELETE CASCADE,
  amount_cents int NOT NULL CHECK (amount_cents >= 0),
  method       text NOT NULL CHECK (method IN ('cash', 'card', 'online', 'waived')),
  reference    text NOT NULL DEFAULT '',
  taken_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_created_idx ON payments(created_at DESC);

-- Audit trail for barrier opens and other operator actions.
CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  gate_id     uuid REFERENCES gates(id) ON DELETE SET NULL,
  action      text NOT NULL,
  detail      jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_created_idx ON audit_log(created_at DESC);
