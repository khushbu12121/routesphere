# RouteSphere

**Fleet, shipment, dispatch & delivery tracking platform**. It's a compact, working MVP for the RouteSphere project assessment (Project 10).

Dispatchers create and assign shipments, plan routes with a Python optimizer, watch simulated GPS movement on a live board, and close deliveries with proof of delivery. Drivers get a task view. Customers track their own parcels. Warehouse operators see the hub queue. Every rule (roles, lifecycle, capacity, GPS ordering) is enforced by the backend. The UI only reflects it.

> **Simulated vs real:** GPS data, the map, geocoding, the shipping label and the external email/SMS notifications are **simulated/mocked** (see [What is simulated](#what-is-simulated)). Everything else (database, auth, RBAC, lifecycle, ingestion, ETA, route optimization, analytics) is real, working code.

---

## Contents
- [Features](#features)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Folder structure](#folder-structure)
- [Run locally](#run-locally)
- [Environment variables](#environment-variables)
- [Database, migrations & seed data](#database-migrations--seed-data)
- [Demo accounts & a 5-minute demo script](#demo-accounts--a-5-minute-demo-script)
- [API endpoints](#api-endpoints)
- [Route optimization](#route-optimization)
- [GPS tracking & simulation](#gps-tracking--simulation)
- [Security & roles](#security--roles)
- [Testing](#testing)
- [Design decisions & trade-offs](#design-decisions--trade-offs)
- [What is simulated](#what-is-simulated)
- [Known limitations](#known-limitations)

---

## Features

| Area | What works |
|---|---|
| **Dispatcher dashboard** | KPIs (active, delayed, on-time %, success %, available vehicles), 14-day activity chart, alerts (delays, failed deliveries, maintenance due/overdue, failed notification delivery), recent shipments, warehouse queue per hub, status breakdown |
| **Shipments** | Search, status/priority/hub filters, server-side pagination, create (with mock geocoder), detail drawer with lifecycle bar, stops, timeline, GPS history, proof, printable mock label |
| **Dispatch** | Assign/reassign driver + vehicle (transactional, row-locked, capacity-checked, optimistic version), state-machine status changes, delay detection job, proof of delivery with photo upload or demo signature |
| **Live dispatch board** | Schematic map with all active shipments, GPS trails, rejected fixes, warehouses; "live feed" simulation (1 fix / 3 s); ETA, last ping, speed; route planning per vehicle with the optimized stop order drawn on the map |
| **Fleet & drivers** | Vehicles with live load bars, status, next service; drivers with availability/workload; maintenance scheduling and lifecycle (scheduled → in progress → completed keeps vehicle availability in sync); admin can add vehicles |
| **Analytics** | On-time %, deliveries/day (on-time vs late) with a 7-day rolling rate, status breakdown, fleet utilization, driver performance, delayed/failed list, 24 h GPS movement report computed by the Python service |
| **Driver view** | Today's stops in planned order, one-tap next status, deliver with proof, report failed attempt, send location |
| **Customer view** | Own shipments only, live progress + ETA, latest position only (no history), book a shipment |
| **Notifications** | In-app notifications (assigned, delayed, out for delivery, delivered, failed, maintenance) + mock external provider with retries and a failure state |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["Next.js 16 (App Router)<br/>TanStack Query · Tailwind · Recharts"]
  end
  subgraph API["Express API :4000 (system of record owner)"]
    R["Routes /api/v1<br/>auth · shipments · fleet · tracking · routes · analytics"]
    S["Services<br/>state machine · dispatch · ingestion · notifier"]
    J["Delay-detection job (60 s)"]
  end
  PY["FastAPI optimizer :8000<br/>(stateless compute)<br/>optimize · eta · simulate · fleet-report"]
  DB[("PostgreSQL 16")]
  MOCK["Mock providers<br/>geocoder · label · email/SMS"]
  UI -- "REST + JWT" --> R --> S --> DB
  J --> DB
  S -- "HTTP, 4 s timeout, 1 retry,<br/>local fallback for ETA" --> PY
  S --> MOCK
```

**Service boundaries / data ownership**
- **Express API** owns *all* persistent data (PostgreSQL). It is the only writer.
- **FastAPI optimizer** is **stateless**. It receives plain coordinates/time windows and returns computations (route order, ETA, simulated fixes, GPS projections and aggregates). It never touches the database, so there's no duplicated authoritative data.
- **Next.js** is UI only. It talks to the Express API.

**Trace of one user journey (Assign → Simulate → Deliver):**
1. UI `POST /shipments/:id/assign` → `dispatch.assignShipment` opens a transaction, `SELECT … FOR UPDATE` on shipment + vehicle + driver, checks version/capacity/vehicle state, inserts the assignment, runs `changeStatus(created→assigned)` (writes `shipment_status_history` and `activity_log`), and inserts notifications. Then it commits. ETA is refreshed through the Python `/eta`.
2. UI `POST /tracking/simulate` → Express asks Python `/simulate` for the next N fixes and pushes each one through **the same ingestion path a device uses** (`ingestEvent`). Each fix is deduplicated, ordered, plausibility-checked, stored, and the latest position is projected.
3. UI `POST /shipments/:id/proof` → transaction inserts `delivery_proofs`, transitions to `delivered`, completes stops, releases the assignment (vehicle/driver become available if idle) and notifies the customer.

### Data model (ER)

```mermaid
erDiagram
  users ||--o| drivers : "is"
  users ||--o{ shipments : "customer of"
  users ||--o{ refresh_tokens : has
  warehouses ||--o{ shipments : "origin"
  warehouses ||--o{ vehicles : "home"
  shipments ||--o{ shipment_assignments : "assigned via"
  drivers ||--o{ shipment_assignments : ""
  vehicles ||--o{ shipment_assignments : ""
  shipments ||--|{ stops : "pickup + delivery"
  route_plans ||--o{ stops : "sequences"
  vehicles ||--o{ route_plans : ""
  shipments ||--o{ gps_events : "history"
  shipments ||--o{ shipment_status_history : "timeline"
  shipments ||--o| delivery_proofs : "POD"
  vehicles ||--o{ maintenance_records : ""
  users ||--o{ notifications : ""
  users ||--o{ activity_log : "actor"
```

Key constraints (in `api/db/migrations/001_init.sql`): CHECKs on every status/role/enum, coordinate range checks, `weight > 0`, `UNIQUE (shipment_id, event_id)` on GPS events (idempotency), a **partial unique index** so a shipment can have only one *active* assignment, `UNIQUE (shipment_id)` on proofs, and indexes for the measured query patterns (status, customer, GPS by shipment+time, active assignments by driver/vehicle).

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | Next.js 16 App Router, React 19, TypeScript, Tailwind v4, TanStack Query, Recharts, Lucide | Required stack; Query handles caching/refetch/polling for live data |
| API | Node 22, Express 5, TypeScript (run with `tsx`), Zod validation | Express 5 forwards async errors natively; Zod gives typed validation |
| DB access | `pg` with hand-written SQL + a tiny `tx()` helper | Explicit `FOR UPDATE`, `SKIP LOCKED`, partial indexes and lateral joins are clearer in SQL than via an ORM. Easy to explain in review |
| Python | FastAPI, Pydantic v2, pytest | Required; Pydantic validates all optimizer input |
| Auth | JWT access token (2 h) + rotating, revocable refresh tokens (hashed in DB), bcrypt | |
| Infra | Docker Compose (Postgres, API, optimizer, web), health/readiness endpoints, GitHub Actions workflow file | |
| Docs | OpenAPI 3 (Swagger UI at `/api/docs`) + Postman collection | |

## Folder structure

```
routesphere/
├── api/                         Express API (TypeScript)
│   ├── db/migrations/001_init.sql   schema (tables, constraints, indexes)
│   ├── db/migrate.ts                forward-only migration runner (--reset for dev)
│   ├── db/seed.ts                   deterministic synthetic demo data
│   ├── openapi.yaml                 API spec (served at /api/docs)
│   ├── src/app.ts                   app wiring: middleware, health, routers, error handler
│   ├── src/index.ts                 server start, delay job, graceful shutdown
│   ├── src/middleware/              auth (JWT + RBAC), request id + structured logs + metrics
│   ├── src/modules/*.routes.ts      HTTP layer per domain
│   ├── src/services/                business logic: statusMachine, dispatch, tracking, eta,
│   │                                shipments, access (resource-level authz), notifier, geo
│   └── tests/                       Vitest + Supertest API tests (real Postgres test DB)
├── optimizer/                   FastAPI service (Python)
│   ├── app/routing.py               route heuristic (capacity, windows, NN + 2-opt)
│   ├── app/tracking.py              ETA, GPS simulation, projection, fleet report
│   ├── app/models.py                Pydantic contracts
│   ├── tests/                       pytest
│   └── benchmark.py                 correctness/performance benchmark
├── web/                         Next.js frontend
│   ├── src/app/(app)/               dashboard, shipments, tracking, fleet, analytics, tasks, track
│   ├── src/app/login/               login with demo accounts
│   ├── src/components/              AppShell, ShipmentDrawer, ShipmentActions (modals),
│   │                                TrackingMap (schematic SVG map), CreateShipmentModal, ui.tsx
│   └── src/lib/                     api client (token refresh), auth context, formatting, toasts
├── docs/                        Postman collection, incident runbook
├── .github/workflows/ci.yml     CI definition (tests, lint, build, audit)
└── docker-compose.yml
```

## Run locally

### Option A: without Docker (what this project was built and tested with)

Prerequisites: **Node 20+ (22 recommended), Python 3.11+, PostgreSQL 14+**.

```bash
# 1. Database (once)
psql -U postgres -c "CREATE USER routesphere WITH PASSWORD 'routesphere' CREATEDB;"
psql -U postgres -c "CREATE DATABASE routesphere OWNER routesphere;"
psql -U postgres -c "CREATE DATABASE routesphere_test OWNER routesphere;"   # for API tests

# 2. Install
cd api && npm install && cp .env.example .env && cd ..
cd web && npm install && cp .env.example .env.local && cd ..
cd optimizer && pip install -r requirements.txt && cd ..     # use a venv if you prefer

# 3. Migrate + seed
cd api && npm run db:reset && cd ..        # drops & recreates schema, then seeds demo data

# 4. Start the three services (three terminals)
cd optimizer && python3 -m uvicorn app.main:app --port 8000
cd api && npm run dev                      # http://localhost:4000  (Swagger: /api/docs)
cd web && npm run dev                      # http://localhost:3000
```

Open **http://localhost:3000** and sign in with a demo account (the dispatcher is pre-filled).

### Option B: Docker Compose

```bash
docker compose up --build -d
docker compose exec api npx tsx db/seed.ts     # load demo data (migrations run on start)
# UI http://localhost:3000 · API http://localhost:4000 · Optimizer http://localhost:8000/docs
```

*(The Compose file and Dockerfiles were written for this project but could not be executed in the build environment, which had no Docker daemon. Option A is the verified path.)*

### Health & ops endpoints
- `GET :4000/health` is liveness. `GET :4000/ready` checks the DB and optimizer (`503` if the DB is down).
- `GET :4000/metrics` returns request count, 5xx count, and GPS accepted/duplicate/out-of-order counters.
- `GET :8000/health` is the optimizer's liveness check.
- Every response has an `x-request-id` header, which also appears in the JSON logs.

## Environment variables

**api/.env** (see `api/.env.example`)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4000` | API port |
| `DATABASE_URL` | `postgres://routesphere:routesphere@localhost:5432/routesphere` | Postgres connection |
| `JWT_SECRET` / `JWT_REFRESH_SECRET` | dev placeholders | **Change outside local dev** |
| `OPTIMIZER_URL` | `http://localhost:8000` | FastAPI service |
| `OPTIMIZER_TIMEOUT_MS` | `4000` | Per-call timeout |
| `CORS_ORIGIN` | `http://localhost:3000` | Allowed UI origin(s), comma-separated |
| `NOTIFY_FAILURE_RATE` | `0.2` | Failure rate of the mock email/SMS provider (exercises retries) |
| `DELAY_JOB_INTERVAL_MS` | `60000` | Delay detection interval (`0` disables) |
| `TEST_DATABASE_URL` | `…/routesphere_test` | Used by `npm test` |

**web/.env.local**: `NEXT_PUBLIC_API_URL=http://localhost:4000/api/v1`

The optimizer needs no configuration. No real secrets or API keys are needed anywhere.

## Database, migrations & seed data

- `npm run db:migrate` applies pending files in `api/db/migrations/` (tracked in `schema_migrations`, each in a transaction).
- `npm run db:reset` **drops the schema**, migrates and seeds (dev only).
- `npm run db:seed` re-seeds (truncates data first).

The seed is deterministic and fully synthetic, set in the Delhi NCR region. It creates 3 hubs (Okhla, Udyog Vihar, Noida Sec 63), 10 vehicles (bikes, vans, trucks; one in maintenance, one inactive), 7 drivers, 5 customer companies, and **~77 shipments**: ~55 delivered over the last 30 days (≈13% late, so analytics are meaningful), failed and cancelled ones, plus a live set (awaiting dispatch, assigned, picked up, in transit with GPS trails, out for delivery, delayed). It also adds maintenance records (overdue, due soon, in progress, completed) and notifications.

## Demo accounts & a 5-minute demo script

All passwords: **`Password123!`**

| Role | Email | Sees |
|---|---|---|
| Dispatcher | `dispatcher@routesphere.dev` | Dashboard, shipments, live dispatch, fleet, analytics (full dispatch rights) |
| Fleet admin | `admin@routesphere.dev` | Everything + add vehicles |
| Warehouse operator | `warehouse@routesphere.dev` | Same screens; can only mark shipments *picked up* |
| Driver | `driver@routesphere.dev` | My Tasks (own assignments only) |
| Customer | `customer@routesphere.dev` | My Shipments (own only, no location history) |

**Demo script**
1. **Dispatcher → Dashboard:** KPIs, alerts and the warehouse queue.
2. **Shipments → New shipment:** type "saket" in destination (mock geocoder) and create. The drawer opens.
3. **Assign:** pick a driver + vehicle. Try the 40 kg bike with a heavy parcel to see `CAPACITY_EXCEEDED`.
4. **Simulate GPS** (and **+ inject faults**). The toast reports e.g. `4 accepted, 1 duplicate, 1 out-of-order`. The Tracking tab shows the trail and the flagged rows. Status auto-advances assigned → picked up → in transit.
5. **Live dispatch:** select a shipment and click **Start live feed**. The dot moves every 3 s, ETA updates, and it switches to *Out for delivery* within 2 km. Choose a vehicle and click **Optimize** to see the stop sequence on the map.
6. Back in the drawer: **Record delivery** (upload a photo or "Use demo signature"). The Proof tab shows it, and the customer gets a notification.
7. **Fleet → Maintenance:** start a scheduled job (vehicle goes to *maintenance* and can't be dispatched), then complete it.
8. Log in as **customer**. Only their parcels are shown, and the tracking tab has no GPS history. Log in as **driver**: tasks in route order, one-tap status, deliver.
9. Open **http://localhost:4000/api/docs** to try the API.

## API endpoints

Base URL `http://localhost:4000/api/v1`. All endpoints except `/auth/*` need `Authorization: Bearer <token>`.
Full spec: `api/openapi.yaml` (Swagger UI at `/api/docs`). Postman: `docs/RouteSphere.postman_collection.json` (the *Login* request stores the token).

Success → `{ data, meta? }`. Error → `{ error: { code, message, details }, requestId }`. There are never stack traces.

| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | `/auth/login` · `/auth/refresh` · `/auth/logout` · GET `/auth/me` | public / any | refresh token rotation + revocation |
| GET | `/shipments?q&status&priority&warehouseId&page&pageSize` | all (scoped) | driver → assigned only, customer → own only |
| POST | `/shipments` | admin, dispatcher, customer | creates pickup + delivery stops |
| GET | `/shipments/:id` | all (scoped) | includes stops, timeline, proof, `allowedTransitions`; GPS history omitted for customers |
| PATCH | `/shipments/:id/status` | admin, dispatcher, warehouse*, driver* | state machine; *role-limited targets |
| POST | `/shipments/:id/assign` | admin, dispatcher | transactional, capacity check, `expectedVersion` |
| POST | `/shipments/:id/proof` | admin, dispatcher, driver (own) | marks delivered |
| GET | `/shipments/:id/eta` · `/events` · `/label` | scoped / staff+driver / staff | ETA via Python with fallback; mock label |
| POST | `/tracking/events` | admin, dispatcher, driver (own) | single or `{events:[…]}` batch ≤ 200 |
| POST | `/tracking/simulate` | admin, dispatcher | simulated fixes (+ `injectFaults`) |
| GET | `/tracking/live` | staff | latest position of active shipments |
| POST | `/tracking/detect-delays` | admin, dispatcher | also runs every 60 s |
| POST | `/routes/optimize` · GET `/routes` | ops / staff | persists the optimized plan |
| GET/POST/PATCH | `/fleet/vehicles`, `/fleet/drivers`, `/fleet/maintenance` | staff read; ops/admin write | |
| GET | `/fleet/drivers/me/tasks` | driver | |
| GET | `/analytics/dashboard` · `/performance` · `/fleet-report` | staff | fleet-report computed by Python |
| GET/POST | `/notifications`, `/:id/read`, `/read-all`, `/:id/retry` | all / ops for retry | |
| GET | `/meta/warehouses` · `/meta/geocode?q=` · `/meta/customers` · `/meta/activity` | various | mock geocoder; audit log |

**Shipment lifecycle** (enforced in `api/src/services/statusMachine.ts`):

```
created → assigned → picked_up → in_transit → out_for_delivery → delivered
   │          │           │            │               │  └→ failed_delivery → out_for_delivery (re-attempt) | cancelled
   └→ cancelled└→ delayed ←┴────────────┴───────────────┘
delayed → in_transit | out_for_delivery | delivered | failed_delivery | cancelled
```
`delivered` only via `/proof`; `assigned` only via `/assign`; `delivered`/`cancelled` are terminal. Invalid moves return **409 `INVALID_TRANSITION`**.

## Route optimization

`POST :8000/optimize` (called by `POST /api/v1/routes/optimize`). Code: `optimizer/app/routing.py`.

**Algorithm:** capacity filter → time-window-aware nearest neighbour (with look-ahead) → 2-opt.
1. **Capacity:** all stops are deliveries loaded at the start, so total demand must fit the vehicle. If it doesn't, stops are admitted by earliest deadline until full. The rest come back as `unassigned` with a reason. They are never silently dropped.
2. **Construction:** from the current position, go to the nearest stop that can still be reached before its window closes. **Look-ahead:** if going there first would make another currently-reachable deadline stop late, serve the tighter one first. If no stop is reachable in time, take the earliest deadline (minimises cascading lateness) and report `late_by_min`. Arriving before `window_start` means waiting.
3. **2-opt improvement:** segment reversals are accepted only if they reduce distance **and** do not increase total lateness. Distance deltas use a precomputed matrix (O(1) per candidate), and the full time simulation runs only for improving candidates.

Distances are haversine × 1.3 road factor. Travel time uses a per-vehicle-type average speed (bike 30, van 28, truck 22 km/h) + 5 min service per stop.

**Sample input/output**

```json
POST /optimize
{ "start": {"lat": 28.5355, "lng": 77.271}, "start_time": "2026-12-01T09:00:00Z",
  "vehicle": {"capacity_kg": 100, "avg_speed_kmh": 28},
  "stops": [{"id": "A", "lat": 28.5355, "lng": 77.33, "demand_kg": 10},
            {"id": "B", "lat": 28.5355, "lng": 77.29, "demand_kg": 10, "window_end": "2026-12-01T09:30:00Z"}] }
→ { "algorithm": "nearest-neighbour+time-windows", "sequence": [{"stop_id": "B", "order": 1, "arrival": "…", "late_by_min": 0, "load_after_kg": 10, …}, {"stop_id": "A", …}],
    "unassigned": [], "total_distance_km": 7.49, "total_duration_min": 26.1, "total_load_kg": 20, "warnings": [] }
```

**Benchmark** (`python optimizer/benchmark.py`, random NCR stops vs a random order):

| stops | heuristic | random order | saving | time |
|---|---|---|---|---|
| 10 | 110 km | 271 km | 59% | ~1 ms |
| 25 | 210 km | 710 km | 71% | ~2 ms |
| 50 | 282 km | 1345 km | 79% | ~7 ms |
| 100 | 383 km | 2747 km | 86% | ~20 ms |

**Limitations:** it is a heuristic, not an optimum (no exact VRP / OR-Tools). It uses straight-line × factor rather than a road network, constant speeds with no traffic, and a single vehicle per call (no multi-vehicle assignment). It handles deliveries only (no pickup-and-delivery pairing), and windows are soft (lateness is reported, not forbidden).

## GPS tracking & simulation

**Ingestion** (`api/src/services/tracking.ts → ingestEvent`), per event:
- **Validation** (Zod): lat ∈ [-90, 90], lng ∈ [-180, 180], `(0,0)` rejected, `recordedAt` not in the future (> 2 min) or older than 7 days, speed/heading ranges → `422`.
- **Association & authorization:** the shipment must be trackable (assigned … delayed) else `409`. A driver may only post for shipments actively assigned to them (`404` otherwise). Customers cannot post (`403`). The vehicle id comes from the active assignment.
- **Duplicates:** `UNIQUE (shipment_id, event_id)` + `ON CONFLICT DO NOTHING`. The same event delivered twice is stored once and reported as `duplicate`.
- **Out-of-order:** events with `recordedAt ≤` the current latest are **stored** (history is preserved) with `out_of_order = true`, but **never move the latest position backwards**.
- **Implausible jumps:** a fix implying > 160 km/h from the last trusted fix is stored with `anomaly` set and ignored for the latest position (GPS glitch protection).
- **Concurrency:** the shipment row is locked `FOR UPDATE`, so concurrent events for one shipment serialize.
- **Vehicle-level position:** an accepted fix also moves every other parcel loaded on the same vehicle (forward-in-time only), without duplicating their history.
- **ETA:** recomputed after ingestion by the Python `/eta`. If the service is down, the same formula runs locally and the result is labelled `source: "fallback"`.

The Python service mirrors the same projection logic as a pure function (`POST /tracking/project`, unit-tested) and aggregates movement (`/tracking/fleet-report`, shown on Analytics).

**Simulation (clearly simulated data):** `POST /tracking/simulate` asks Python `/simulate` for the next N fixes along a straight path toward the destination (average speed + small lateral jitter, deterministic seed) and feeds them through `ingestEvent`, the same code path a real device would use. With `injectFaults: true` it also re-sends one already-sent event (→ `duplicate`) and one stale 10-minute-old event (→ `out_of_order`). It auto-advances the lifecycle (assigned → picked up → in transit, and → out for delivery within 2 km). The **Live dispatch → Start live feed** button calls it every 3 s.

## Security & roles

- **Authentication:** bcrypt password hashes, JWT access tokens (2 h), refresh tokens are random 256-bit values stored **hashed**, rotated on every refresh (reuse fails) and revoked on logout.
- **Route-level RBAC:** `requireRole(...)` on every mutating/sensitive route.
- **Resource-level authorization** (`services/access.ts`): drivers only see/modify shipments actively assigned to them, and customers only their own. Both get **404 rather than 403** for others' shipments, so existence isn't leaked. Customers never receive GPS history or driver/vehicle ids. Status targets are limited per role (e.g. warehouse → `picked_up` only).
- **Input validation** on every endpoint (Zod / Pydantic). Errors are safe and structured, with no stack traces. A unique-violation maps to `409` and a check-violation to `422`.
- Helmet headers, CORS allow-list, 2 MB body limit, proof images restricted to `data:image/*` ≤ ~1 MB.
- Logs are structured JSON with request ids and contain no tokens, passwords or GPS payloads.

## Testing

```bash
cd api && npm test                    # 43 Vitest + Supertest tests against a real Postgres test DB
cd optimizer && python3 -m pytest -q  # 17 pytest tests
cd optimizer && python3 benchmark.py  # optimizer benchmark
cd web && npm run lint && npm run typecheck && npm run build
```

The API tests reset and seed `routesphere_test` automatically. Coverage by area:

| Area | Tests |
|---|---|
| Auth | login success/failure, validation, refresh rotation + reuse rejection, missing/invalid token, role enforcement, health/ready |
| Shipments | create, invalid input (field-level errors), pagination/filtering, cross-customer isolation (404), customers get no GPS history |
| State machine | skipping states → 409, delivered requires proof, full happy path to delivered with timeline + assignment release, terminal state, proof too early, warehouse/driver role limits |
| Dispatch | capacity exceeded, vehicle in maintenance, **concurrent assignment** (one 201, one 409, exactly one active row), only ops can assign, delay detection is idempotent + notifies |
| GPS | valid ingest, impossible coordinates (lat, lng, 0/0), future timestamps, **duplicates**, **out-of-order**, mixed batch, implausible jump, non-trackable shipment, driver/customer authorization, ETA fallback, simulation with injected faults, vehicle-level position |
| Routes | plan persisted in the returned order (service mocked), **service down → 503** with a safe body, invalid input |
| Notifications | retry until success, provider outage → `failed` after 3 attempts, per-user scoping, mark-all-read |
| Python | ordering, capacity overflow, time-window priority, waiting for window start, lateness reporting, 2-opt never worse, validation errors, ETA, deterministic simulation, projection with duplicates/out-of-order/glitches, fleet report |

## Design decisions & trade-offs

- **No Redis/BullMQ.** The one background job (delay detection) is short, idempotent (only touches shipments not already delayed) and safe to overlap (`FOR UPDATE SKIP LOCKED`), so a DB-backed interval is enough. Notification retries are in-process with exponential backoff, and the outcome is persisted (`channel_status`, `attempts`), with a manual retry endpoint as the recovery path. A queue becomes worthwhile with multiple API replicas or high GPS volume (see limitations).
- **Raw SQL over an ORM.** It keeps locking, partial indexes and aggregate queries explicit and reviewable.
- **Python is stateless.** No shared database means no ownership ambiguity. Express retries Python calls only because they are pure computations (safe to retry). Client errors (4xx) are not retried.
- **Optimistic + pessimistic concurrency.** Row locks serialize writers, and `version` + `expectedVersion` rejects stale UIs (`409`).
- **Schematic map.** It is honest about being simulated rather than pretending to be a real basemap. Swap `TrackingMap` for Leaflet/Mapbox when a key is available. Coordinates are already real WGS84.

## What is simulated

| Thing | Status |
|---|---|
| GPS positions | **Simulated** by the Python `/simulate` (or the driver "Send location" button). Ingestion, validation, dedupe and ordering are real |
| Map | **Schematic SVG** with a few reference features, labelled "Simulated map". Not a real basemap |
| Geocoding | **Mock gazetteer** of 18 Delhi-NCR localities (`/meta/geocode`) |
| Shipping label | **Mock label provider** (`/shipments/:id/label`) |
| Email/SMS notifications | **Mock provider** that randomly fails (`NOTIFY_FAILURE_RATE`) to exercise retries. In-app notifications are real |
| Seed data | Synthetic people, companies and addresses |
| Everything else | Real: Postgres persistence, JWT/RBAC, lifecycle, assignment, capacity, ETA math, route optimization, analytics |

## Known limitations

- Not deployed (by request). There is no HTTPS, reverse proxy, backups or monitoring stack. Docker Compose was not executed in the build environment.
- GitHub collaboration/CI assessments: the workflow file is included but has not been run, and there is no git history (by request).
- Access tokens are stateless JWTs (valid until expiry after logout). Refresh tokens are revocable. Tokens are kept in `localStorage` for simplicity (an httpOnly cookie would be safer).
- Notification read-state for ops broadcasts is shared by all staff.
- The delay job and notification retries run in the API process. With multiple API instances you'd move them to a queue (BullMQ/Redis) or a single scheduler.
- Webhooks for external carriers are not implemented. The ingestion API accepts device batches directly.
- No Playwright E2E suite is checked in. UI flows were verified manually with a headless browser during development.
- The optimizer limitations are listed [above](#route-optimization). The ETA is a straight-line × factor estimate.

See `docs/INCIDENTS.md` for the incident runbook (wrong GPS position, delayed tracking, route calculation failure, backlog, notification outage).
