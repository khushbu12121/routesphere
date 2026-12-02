-- RouteSphere initial schema. PostgreSQL is the system of record; the Express API owns all tables.

CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin','dispatcher','warehouse','driver','customer')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE refresh_tokens (
  id          SERIAL PRIMARY KEY,
  user_id     INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE warehouses (
  id     SERIAL PRIMARY KEY,
  code   TEXT NOT NULL UNIQUE,
  name   TEXT NOT NULL,
  city   TEXT NOT NULL,
  lat    DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng    DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180)
);

CREATE TABLE vehicles (
  id                SERIAL PRIMARY KEY,
  plate             TEXT NOT NULL UNIQUE,
  model             TEXT NOT NULL,
  type              TEXT NOT NULL CHECK (type IN ('bike','van','truck')),
  capacity_kg       NUMERIC(10,2) NOT NULL CHECK (capacity_kg > 0),
  status            TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','in_use','maintenance','inactive')),
  odometer_km       INT NOT NULL DEFAULT 0 CHECK (odometer_km >= 0),
  home_warehouse_id INT REFERENCES warehouses(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE drivers (
  id          SERIAL PRIMARY KEY,
  user_id     INT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  phone       TEXT NOT NULL,
  license_no  TEXT NOT NULL UNIQUE,
  status      TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','on_duty','off_duty')),
  rating      NUMERIC(2,1) NOT NULL DEFAULT 4.5,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE shipments (
  id                  SERIAL PRIMARY KEY,
  tracking_code       TEXT NOT NULL UNIQUE,
  customer_id         INT NOT NULL REFERENCES users(id),
  origin_warehouse_id INT NOT NULL REFERENCES warehouses(id),
  dest_address        TEXT NOT NULL,
  dest_lat            DOUBLE PRECISION NOT NULL CHECK (dest_lat BETWEEN -90 AND 90),
  dest_lng            DOUBLE PRECISION NOT NULL CHECK (dest_lng BETWEEN -180 AND 180),
  recipient_name      TEXT NOT NULL,
  recipient_phone     TEXT,
  weight_kg           NUMERIC(10,2) NOT NULL CHECK (weight_kg > 0),
  priority            TEXT NOT NULL DEFAULT 'standard' CHECK (priority IN ('standard','express','critical')),
  status              TEXT NOT NULL DEFAULT 'created' CHECK (status IN
                        ('created','assigned','picked_up','in_transit','out_for_delivery','delivered','delayed','failed_delivery','cancelled')),
  window_start        TIMESTAMPTZ,
  promised_by         TIMESTAMPTZ NOT NULL,
  eta                 TIMESTAMPTZ,
  current_lat         DOUBLE PRECISION,
  current_lng         DOUBLE PRECISION,
  last_location_at    TIMESTAMPTZ,
  delivered_at        TIMESTAMPTZ,
  version             INT NOT NULL DEFAULT 1,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_shipments_status ON shipments(status);
CREATE INDEX idx_shipments_customer ON shipments(customer_id);
CREATE INDEX idx_shipments_created ON shipments(created_at DESC);

CREATE TABLE shipment_assignments (
  id            SERIAL PRIMARY KEY,
  shipment_id   INT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  driver_id     INT NOT NULL REFERENCES drivers(id),
  vehicle_id    INT NOT NULL REFERENCES vehicles(id),
  assigned_by   INT REFERENCES users(id),
  active        BOOLEAN NOT NULL DEFAULT true,
  assigned_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_at   TIMESTAMPTZ
);
-- A shipment can only have one active assignment at a time (guards concurrent assignment).
CREATE UNIQUE INDEX uq_active_assignment ON shipment_assignments(shipment_id) WHERE active;
CREATE INDEX idx_assign_driver ON shipment_assignments(driver_id) WHERE active;
CREATE INDEX idx_assign_vehicle ON shipment_assignments(vehicle_id) WHERE active;

CREATE TABLE route_plans (
  id                  SERIAL PRIMARY KEY,
  vehicle_id          INT NOT NULL REFERENCES vehicles(id),
  driver_id           INT REFERENCES drivers(id),
  created_by          INT REFERENCES users(id),
  algorithm           TEXT NOT NULL,
  total_distance_km   NUMERIC(10,2) NOT NULL,
  total_duration_min  NUMERIC(10,1) NOT NULL,
  total_load_kg       NUMERIC(10,2) NOT NULL,
  warnings            JSONB NOT NULL DEFAULT '[]',
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','superseded','completed')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_route_plans_vehicle ON route_plans(vehicle_id, created_at DESC);

CREATE TABLE stops (
  id              SERIAL PRIMARY KEY,
  shipment_id     INT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  route_plan_id   INT REFERENCES route_plans(id) ON DELETE SET NULL,
  type            TEXT NOT NULL CHECK (type IN ('pickup','delivery')),
  sequence        INT,
  address         TEXT NOT NULL,
  lat             DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng             DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
  window_start    TIMESTAMPTZ,
  window_end      TIMESTAMPTZ,
  planned_eta     TIMESTAMPTZ,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','skipped')),
  completed_at    TIMESTAMPTZ,
  UNIQUE (shipment_id, type)
);
CREATE INDEX idx_stops_route ON stops(route_plan_id, sequence);

CREATE TABLE gps_events (
  id              BIGSERIAL PRIMARY KEY,
  event_id        TEXT NOT NULL,
  shipment_id     INT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  vehicle_id      INT REFERENCES vehicles(id),
  lat             DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng             DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
  speed_kmh       NUMERIC(6,1),
  heading         NUMERIC(5,1),
  recorded_at     TIMESTAMPTZ NOT NULL,
  received_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  out_of_order    BOOLEAN NOT NULL DEFAULT false,
  anomaly         TEXT,
  source          TEXT NOT NULL DEFAULT 'simulator' CHECK (source IN ('simulator','device','api')),
  -- Idempotency: the same device event delivered twice is stored once.
  UNIQUE (shipment_id, event_id)
);
CREATE INDEX idx_gps_shipment_time ON gps_events(shipment_id, recorded_at DESC);

CREATE TABLE shipment_status_history (
  id           SERIAL PRIMARY KEY,
  shipment_id  INT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  from_status  TEXT,
  to_status    TEXT NOT NULL,
  changed_by   INT REFERENCES users(id),
  note         TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_status_history_shipment ON shipment_status_history(shipment_id, created_at);

CREATE TABLE delivery_proofs (
  id              SERIAL PRIMARY KEY,
  shipment_id     INT NOT NULL UNIQUE REFERENCES shipments(id) ON DELETE CASCADE,
  recipient_name  TEXT NOT NULL,
  notes           TEXT,
  delivered_at    TIMESTAMPTZ NOT NULL,
  image_data      TEXT,
  captured_by     INT REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE maintenance_records (
  id              SERIAL PRIMARY KEY,
  vehicle_id      INT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  type            TEXT NOT NULL CHECK (type IN ('service','repair','inspection','tyres','insurance')),
  status          TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','in_progress','completed')),
  scheduled_date  DATE NOT NULL,
  completed_date  DATE,
  cost            NUMERIC(10,2) CHECK (cost >= 0),
  notes           TEXT,
  created_by      INT REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_maintenance_vehicle ON maintenance_records(vehicle_id, scheduled_date DESC);

CREATE TABLE notifications (
  id              SERIAL PRIMARY KEY,
  user_id         INT REFERENCES users(id) ON DELETE CASCADE, -- NULL = operations team broadcast
  type            TEXT NOT NULL,
  title           TEXT NOT NULL,
  message         TEXT NOT NULL,
  shipment_id     INT REFERENCES shipments(id) ON DELETE CASCADE,
  channel_status  TEXT NOT NULL DEFAULT 'in_app' CHECK (channel_status IN ('in_app','sent','failed')),
  attempts        INT NOT NULL DEFAULT 0,
  read_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_notifications_user ON notifications(user_id, created_at DESC);

CREATE TABLE activity_log (
  id           BIGSERIAL PRIMARY KEY,
  actor_id     INT REFERENCES users(id) ON DELETE SET NULL,
  action       TEXT NOT NULL,
  entity_type  TEXT NOT NULL,
  entity_id    INT,
  details      JSONB NOT NULL DEFAULT '{}',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_activity_created ON activity_log(created_at DESC);
