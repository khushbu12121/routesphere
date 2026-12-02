# RouteSphere
### Fleet, Shipment, Dispatch & Delivery Tracking Platform

[![CI](https://github.com/khushbu12121/routesphere/actions/workflows/ci.yml/badge.svg)](https://github.com/khushbu12121/routesphere/actions/workflows/ci.yml)
[![GitHub](https://img.shields.io/badge/GitHub-Public%20Repository-181717?logo=github)](https://github.com/khushbu12121/routesphere)
[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5%2B-blue?logo=typescript)](https://www.typescriptlang.org/)
[![Python](https://img.shields.io/badge/Python-3.12%2B-blue?logo=python)](https://www.python.org/)
[![PostgreSQL](https://img.shields.io/badge/Database-PostgreSQL-336791?logo=postgresql)](https://www.postgresql.org/)

RouteSphere is a full-stack logistics and fleet management platform designed to manage shipment orders, dispatch operations, vehicle assignments, route optimization, GPS tracking, delivery confirmation, maintenance, notifications, and operational analytics through a centralized application.

The platform supports dispatchers, fleet administrators, warehouse operators, drivers, and customers through role-based workflows. It combines a Next.js web application, a modular Express API, a Python-based route optimization service, and PostgreSQL persistence.

The project was developed as a technical hands-on assessment with an emphasis on backend business rules, data integrity, reliable event processing, service separation, automated testing, and containerized development.

**Repository:** https://github.com/khushbu12121/routesphere

---

## Table of Contents

- [Project Overview](#project-overview)
- [Key Features](#key-features)
- [Technology Stack](#technology-stack)
- [System Architecture](#system-architecture)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Environment Configuration](#environment-configuration)
- [Database and Seed Data](#database-and-seed-data)
- [Demo Accounts](#demo-accounts)
- [Application Modules](#application-modules)
- [Route Optimization](#route-optimization)
- [GPS Tracking and Event Processing](#gps-tracking-and-event-processing)
- [API Documentation](#api-documentation)
- [Testing and Quality Assurance](#testing-and-quality-assurance)
- [Continuous Integration](#continuous-integration)
- [Architecture and Technical Documentation](#architecture-and-technical-documentation)
- [Security and Reliability](#security-and-reliability)
- [Simulated Integrations](#simulated-integrations)
- [Known Limitations](#known-limitations)
- [Future Improvements](#future-improvements)

---

## Project Overview

Logistics operations involve multiple connected processes, including shipment creation, vehicle allocation, driver assignment, route planning, delivery tracking, and proof of delivery.

RouteSphere brings these workflows together in one platform.

The application provides:

- Centralized shipment and order management.
- Role-based access for different operational users.
- Driver and vehicle assignment with capacity validation.
- Route planning using a dedicated Python optimization service.
- GPS event ingestion with duplicate and out-of-order event handling.
- Estimated arrival time calculations.
- Delivery proof recording.
- Vehicle maintenance management.
- Operational dashboards, analytics, and notifications.
- Audit and activity tracking.

The backend is responsible for enforcing authorization, shipment lifecycle transitions, capacity constraints, event ordering, and transactional operations rather than relying on frontend-only validation.

**Important:** GPS movement, the schematic map, geocoding, shipping labels, and external email/SMS integrations are simulated or mocked. Their corresponding application workflows and backend processing are implemented.

---

## Key Features

| Module | Capabilities |
|---|---|
| Dashboard | Operational KPIs, shipment status distribution, activity charts, alerts, warehouse queues, and recent shipments |
| Shipment Management | Create, search, filter, paginate, and inspect shipments with stops, status history, tracking information, and delivery proof |
| Dispatch Management | Assign or reassign drivers and vehicles, validate vehicle capacity, and enforce shipment lifecycle rules |
| Live Tracking | Display active shipment positions, GPS trails, last ping, speed, and estimated arrival time |
| Route Optimization | Generate optimized delivery sequences using capacity and time-window constraints |
| Fleet Management | Manage vehicles, vehicle availability, driver workload, and fleet utilization |
| Maintenance | Schedule and update maintenance records while synchronizing vehicle availability |
| Driver Workspace | View assigned tasks in route order and perform permitted shipment actions |
| Customer Workspace | View personal shipments and their delivery status |
| Notifications | In-app notifications, unread counts, read actions, and retry handling for failed mock-provider deliveries |
| Analytics | Delivery performance, on-time rates, fleet movement reports, and operational metrics |
| Audit Activity | Record important operational actions for traceability |

---

## Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | Next.js 16, React 19, TypeScript |
| Styling | Tailwind CSS 4 |
| Client Data Management | TanStack Query |
| Charts | Recharts |
| Backend API | Node.js, Express.js, TypeScript |
| Validation | Zod |
| Database | PostgreSQL 16 |
| Database Access | PostgreSQL driver and raw SQL |
| Route Optimization | Python, FastAPI, Pydantic |
| Testing | Vitest, Supertest, pytest |
| API Documentation | OpenAPI 3.0, Swagger UI, Postman |
| Containerization | Docker, Docker Compose |
| CI | GitHub Actions |
| Version Control | Git and GitHub |

---

## System Architecture

RouteSphere follows a service-oriented architecture with three main application services and a shared PostgreSQL database.

```mermaid
flowchart TB
    U["Users: Admin, Dispatcher, Driver, Warehouse, Customer"]

    subgraph Frontend["Frontend Layer"]
        WEB["Next.js 16 / React / TypeScript"]
        UI["Role-Based Dashboards and Workspaces"]
    end

    subgraph Backend["Backend API Layer"]
        API["Express REST API"]
        AUTH["Authentication and RBAC"]
        SHIP["Shipment and Dispatch Services"]
        TRACK["GPS Tracking and ETA"]
        FLEET["Fleet and Maintenance"]
        ANALYTICS["Analytics and Notifications"]
    end

    subgraph Processing["Python Processing Layer"]
        PY["FastAPI Service"]
        ROUTE["Route Optimization"]
        GEO["Geospatial Calculations"]
        PROJ["Tracking Projection and ETA"]
    end

    DB[("PostgreSQL Database")]

    U --> WEB
    WEB --> UI
    UI --> API

    API --> AUTH
    API --> SHIP
    API --> TRACK
    API --> FLEET
    API --> ANALYTICS

    SHIP --> DB
    AUTH --> DB
    TRACK --> DB
    FLEET --> DB
    ANALYTICS --> DB

    API --> PY
    PY --> ROUTE
    PY --> GEO
    PY --> PROJ
```

### Service Responsibilities

**1. Frontend — Next.js**

- Provides role-specific application screens.
- Displays dashboards, shipments, fleet information, and tracking views.
- Communicates with the Express API.
- Handles user interactions, loading states, and application feedback.

**2. Backend — Express and TypeScript**

- Handles authentication and authorization.
- Enforces business rules and shipment lifecycle transitions.
- Manages shipment, driver, vehicle, and maintenance operations.
- Processes GPS events and calculates tracking updates.
- Persists application data in PostgreSQL.
- Communicates with the Python service when specialized calculations are required.

**3. Python Service — FastAPI**

- Handles route optimization.
- Performs geospatial calculations.
- Supports ETA and tracking projection operations.
- Generates simulated GPS movement for demonstration and testing.

**4. PostgreSQL**

- Stores users, shipments, assignments, vehicles, drivers, warehouses, GPS events, route plans, maintenance records, notifications, and audit history.
- Enforces relational integrity through constraints and foreign keys.
- Supports transactional operations and indexed queries.

---

## Project Structure

```text
routesphere/
│
├── .github/
│   └── workflows/
│       └── ci.yml
│
├── api/
│   ├── db/
│   │   ├── migrations/
│   │   │   └── 001_init.sql
│   │   ├── migrate.ts
│   │   └── seed.ts
│   │
│   ├── src/
│   │   ├── middleware/
│   │   ├── modules/
│   │   ├── services/
│   │   ├── lib/
│   │   ├── app.ts
│   │   ├── config.ts
│   │   ├── db.ts
│   │   └── index.ts
│   │
│   ├── tests/
│   ├── Dockerfile
│   ├── openapi.yaml
│   ├── package.json
│   └── .env.example
│
├── optimizer/
│   ├── app/
│   │   ├── geo.py
│   │   ├── main.py
│   │   ├── models.py
│   │   ├── routing.py
│   │   └── tracking.py
│   │
│   ├── tests/
│   ├── benchmark.py
│   ├── requirements.txt
│   └── Dockerfile
│
├── web/
│   ├── src/
│   │   ├── app/
│   │   ├── components/
│   │   └── lib/
│   │
│   ├── Dockerfile
│   ├── package.json
│   └── .env.example
│
├── docs/
│   ├── architecture/
│   │   └── ARCHITECTURE.md
│   ├── INCIDENTS.md
│   └── RouteSphere.postman_collection.json
│
├── docker-compose.yml
├── package.json
├── .gitignore
└── README.md
```

---

## Getting Started

### Prerequisites

Install the following tools:

- Node.js and npm
- Python 3.12 or compatible version
- PostgreSQL 16
- Docker Desktop and Docker Compose (recommended)

Verify installations:

```bash
node --version
npm --version
python --version
docker --version
docker compose version
```

### Option 1: Run with Docker Compose (Recommended)

Docker Compose starts the complete application stack.

**1. Clone the repository**

```bash
git clone https://github.com/khushbu12121/routesphere.git
cd routesphere
```

**2. Create environment files**

PowerShell:

```powershell
Copy-Item api/.env.example api/.env
Copy-Item web/.env.example web/.env.local
```

Linux/macOS:

```bash
cp api/.env.example api/.env
cp web/.env.example web/.env.local
```

**3. Start the services**

```bash
docker compose up --build -d
```

**4. Verify running containers**

```bash
docker compose ps
```

**5. Load demo data if your database is empty**

```bash
docker compose exec api npm run db:seed
```

The API container is configured to run database migrations during startup.

**6. Open the application**

| Service | Local URL |
|---|---|
| Web Application | http://localhost:3006 |
| Express API | http://localhost:4006 |
| Swagger UI | http://localhost:4006/api/docs |
| Python Optimizer | http://localhost:8006 |
| Optimizer API Docs | http://localhost:8006/docs |

**7. Stop the services**

```bash
docker compose down
```

To remove the database volume and its data as well:

```bash
docker compose down -v
```

**Warning:** `docker compose down -v` deletes the persisted database volume. Do not use it if you need to retain your data.

### Docker Port Mapping

| Service | Container Port | Host Port |
|---|---:|---:|
| Web | 3000 | 3006 |
| API | 4000 | 4006 |
| Optimizer | 8000 | 8006 |
| PostgreSQL | 5432 | 5439 |

These are the configured host-to-container port mappings in the project's Docker Compose setup.

### Option 2: Run Services Individually

If you prefer to run the services without Docker, install PostgreSQL and create the application database first.

Create the databases:

```sql
CREATE DATABASE routesphere;
CREATE DATABASE routesphere_test;
```

Install API dependencies:

```bash
cd api
npm ci
```

Create the API environment file using `.env.example` and configure the database connection.

Run migrations and seed data:

```bash
npm run db:reset
```

Install frontend dependencies:

```bash
cd ../web
npm ci
```

Create `.env.local` using `.env.example`.

Install Python dependencies:

```bash
cd ../optimizer
python -m venv .venv
```

Activate the virtual environment:

Windows PowerShell:

```powershell
.venv\Scripts\Activate.ps1
```

Linux/macOS:

```bash
source .venv/bin/activate
```

Install packages:

```bash
pip install -r requirements.txt
```

Start the services in separate terminals.

**Terminal 1 — Python optimizer**

```bash
cd optimizer
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

**Terminal 2 — Express API**

```bash
cd api
npm run dev
```

**Terminal 3 — Next.js frontend**

```bash
cd web
npm run dev
```

Open:

```text
http://localhost:3000
```

For individual local execution, make sure the API and frontend environment variables point to the local service ports.

---

## Environment Configuration

Environment files are intentionally excluded from Git.

Use the example files as templates.

### API — `api/.env`

| Variable | Purpose |
|---|---|
| `PORT` | Express API port |
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | Access token signing secret |
| `JWT_REFRESH_SECRET` | Refresh token signing secret |
| `OPTIMIZER_URL` | Python service URL |
| `CORS_ORIGIN` | Allowed frontend origin |
| `NOTIFY_FAILURE_RATE` | Mock notification provider failure rate |
| `DELAY_JOB_INTERVAL_MS` | Delay detection job interval |

Additional optional configuration may be defined in the API configuration module.

### Frontend — `web/.env.local`

```env
NEXT_PUBLIC_API_URL=http://localhost:4000/api/v1
```

For the Docker-based setup, use the browser-accessible host API URL:

```env
NEXT_PUBLIC_API_URL=http://localhost:4006/api/v1
```

**Note:** The frontend API URL is accessed by the browser, so it must use a URL reachable from the browser rather than an internal Docker service hostname.

The Python optimizer does not require external API keys for the current simulated implementation.

Never commit real credentials, passwords, or production secrets.

---

## Database and Seed Data

RouteSphere uses PostgreSQL for persistent application data.

The initial schema is maintained in:

```text
api/db/migrations/001_init.sql
```

The migration system records applied migrations in `schema_migrations`.

### Main Database Entities

- Users
- Refresh tokens
- Warehouses
- Vehicles
- Drivers
- Shipments
- Shipment assignments
- Route plans
- Stops
- GPS events
- Shipment status history
- Delivery proofs
- Maintenance records
- Notifications
- Activity logs

### Database Commands

Run these commands from the `api` directory:

```bash
npm run db:migrate
npm run db:seed
npm run db:reset
```

- `db:migrate` applies pending migrations.
- `db:seed` loads synthetic demo data.
- `db:reset` recreates the schema and reloads seed data.

**Important:** The reset command is destructive. Use it only in a development database.

### Seed Data

The seed script generates synthetic logistics data, including:

- Warehouses in the Delhi NCR region.
- Vehicles across different vehicle categories.
- Drivers and customer accounts.
- Shipments in different lifecycle states.
- Delivery stops and route information.
- GPS tracking history.
- Maintenance records.
- Application notifications.

This allows the dashboard and analytics modules to display meaningful operational data without using real customer or shipment information.

---

## Demo Accounts

The application includes synthetic demo accounts for the main user roles.

**Demo password:** `Password123!`

| Role | Email | Access |
|---|---|---|
| Administrator | `admin@routesphere.dev` | Administrative operations and vehicle management |
| Dispatcher | `dispatcher@routesphere.dev` | Shipment creation, dispatch, tracking, and analytics |
| Warehouse Operator | `warehouse@routesphere.dev` | Warehouse-specific shipment operations |
| Driver | `driver@routesphere.dev` | Assigned tasks and permitted delivery updates |
| Customer | `customer@routesphere.dev` | Personal shipments and delivery status |

These credentials are intended for local demonstration with the included synthetic seed data. Do not reuse them in a production deployment.

---

## Application Modules

### 1. Dashboard

Provides a consolidated operational overview:

- Active shipments.
- Delayed shipments.
- On-time delivery rate.
- Available vehicle information.
- Recent shipment activity.
- Operational alerts.
- Warehouse queues.
- Shipment status distribution.

### 2. Shipment Management

Supports shipment creation and management through:

- Shipment search and filtering.
- Status, priority, and warehouse filters.
- Server-side pagination.
- Shipment details and stop information.
- Lifecycle timeline.
- GPS event history.
- Delivery proof information.
- Printable mock shipping labels.

### 3. Dispatch Management

Provides operational assignment workflows.

- Assign and reassign drivers.
- Assign vehicles.
- Check vehicle capacity.
- Reject vehicles that cannot accept new work.
- Protect concurrent updates using database transactions and locking.
- Validate shipment state transitions.

### 4. Live Tracking

The tracking interface displays:

- Active shipment positions.
- GPS trails.
- Last received tracking update.
- Speed information.
- ETA information.
- Rejected or anomalous GPS updates.
- Route information.

The map is a schematic visualization, and the GPS movement is simulated.

### 5. Fleet and Maintenance

Fleet operations include:

- Vehicle status.
- Driver availability.
- Driver workload.
- Vehicle capacity and load information.
- Maintenance scheduling.
- Maintenance lifecycle updates.
- Vehicle availability synchronization.

### 6. Driver Workspace

Drivers can:

- View their assigned shipments.
- Follow planned route order.
- Access permitted shipment information.
- Perform role-authorized status updates.
- Submit delivery proof where permitted.

### 7. Customer Workspace

Customers can:

- View their own shipments.
- Check shipment status.
- Follow delivery progress.

Customer access is restricted to their own records.

### 8. Analytics and Notifications

Analytics includes delivery performance, operational metrics, and fleet movement reports.

The notification module supports in-app notifications, read/unread state, and retry handling for failed mock external deliveries.

---

## Route Optimization

Route optimization is implemented as a separate Python FastAPI service.

The Express backend sends optimization requests to the Python service and uses its response to create route plans.

### Optimization Approach

The implementation uses a heuristic consisting of:

1. Vehicle capacity validation.
2. Time-window-aware nearest-neighbour route construction.
3. Look-ahead checks for tighter delivery deadlines.
4. 2-opt route improvement.

The optimizer considers:

- Current starting position.
- Vehicle capacity.
- Delivery stop coordinates.
- Delivery demand.
- Time-window constraints.
- Estimated travel time.
- Service time per stop.

Stops that cannot be assigned within capacity are returned as unassigned rather than silently discarded.

### Benchmark Results

The benchmark compares the heuristic route distance with a random stop ordering.

| Stops | Distance Saving |
|---:|---:|
| 10 | 59.4% |
| 25 | 70.5% |
| 50 | 79.0% |
| 100 | 86.0% |

These figures are observed results from the project's benchmark scenarios, not a guarantee of improvement for every route.

Run the benchmark:

```bash
cd optimizer
python benchmark.py
```

### Optimization Limitations

The current optimizer is a heuristic rather than an exact vehicle-routing solver.

It uses:

- Haversine distance with a road-distance multiplier.
- Approximate vehicle speeds.
- A single-vehicle optimization request.
- Soft delivery time windows.

It does not currently use live traffic, a commercial road-routing provider, or a global multi-vehicle assignment solver.

---

## GPS Tracking and Event Processing

GPS event processing is one of the key backend responsibilities in RouteSphere.

The application is designed to handle duplicate, late, out-of-order, and implausible location updates without corrupting the latest trusted shipment position.

### Event Processing Rules

**1. Validation**

- Validate latitude and longitude ranges.
- Reject invalid coordinates.
- Validate timestamps and tracking values.
- Enforce shipment tracking eligibility.

**2. Duplicate Detection**

Each GPS event uses a unique event identifier.

Duplicate events are prevented using database uniqueness constraints and conflict handling.

**3. Out-of-Order Events**

Older events are retained in the event history but do not move the latest trusted location backwards.

**4. Anomaly Detection**

Implausible GPS jumps are recorded and excluded from the latest trusted position.

**5. Concurrency Protection**

Shipment-level database locking helps serialize concurrent tracking updates for the same shipment.

**6. ETA Calculation**

ETA is calculated using the Python service. The API also supports a local fallback calculation when the optimizer service is unavailable.

### Shipment Lifecycle

```mermaid
stateDiagram-v2
    [*] --> created
    created --> assigned
    created --> cancelled

    assigned --> picked_up
    assigned --> delayed
    assigned --> cancelled

    picked_up --> in_transit
    picked_up --> delayed

    in_transit --> out_for_delivery
    in_transit --> delayed

    delayed --> in_transit
    delayed --> out_for_delivery
    delayed --> failed_delivery

    out_for_delivery --> delivered
    out_for_delivery --> failed_delivery

    failed_delivery --> out_for_delivery
    failed_delivery --> cancelled

    delivered --> [*]
    cancelled --> [*]
```

Shipment transitions are validated by the backend state machine. Delivery completion requires proof of delivery, and assignment is handled through the dedicated assignment operation.

---

## API Documentation

The Express backend exposes REST APIs under:

```text
/api/v1
```

### Main API Groups

| Group | Purpose |
|---|---|
| `/auth` | Login, refresh, logout, current user |
| `/shipments` | Shipment creation, listing, details, status, assignment, proof |
| `/tracking` | GPS ingestion, simulation, live positions, delay detection |
| `/routes` | Route optimization and route plan retrieval |
| `/fleet` | Vehicles, drivers, and maintenance |
| `/analytics` | Dashboard, performance, fleet reports |
| `/notifications` | Notification listing and read/retry operations |
| `/meta` | Warehouses, geocoding, customers, activity |

### Swagger UI

When the API is running:

```text
http://localhost:4006/api/docs
```

For individual local execution:

```text
http://localhost:4000/api/docs
```

### API Specification

```text
api/openapi.yaml
```

### Postman Collection

```text
docs/RouteSphere.postman_collection.json
```

The collection includes request groups for:

- Authentication
- Shipments
- Tracking
- Routes
- Fleet
- Analytics and notifications

Import the collection into Postman and configure the base URL and authentication token before sending protected requests.

### Response and Error Handling

The API uses structured responses and error objects.

Successful responses generally follow:

```json
{
  "data": {},
  "meta": {}
}
```

Errors follow:

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Description of the error",
    "details": {}
  },
  "requestId": "request-id"
}
```

Responses include a request ID for traceability.

---

## Testing and Quality Assurance

RouteSphere includes automated backend and optimizer tests along with frontend quality checks.

### API Tests

```bash
cd api
npm ci
npm test
npm run build
```

The API test suite uses Vitest and Supertest with PostgreSQL.

**43 API tests passed** in the verified test run.

The test setup automatically migrates and seeds the dedicated test database.

Never point `TEST_DATABASE_URL` at a production or important development database because the test setup resets the test schema.

### Python Tests

```bash
cd optimizer
pip install -r requirements.txt
python -m pytest -v
```

**17 Python tests passed** in the verified test run.

### Frontend Checks

```bash
cd web
npm ci
npm run lint
npm run typecheck
npm run build
```

The frontend checks cover ESLint, TypeScript validation, and production compilation.

### Verified Test Summary

| Component | Verified Result |
|---|---|
| API | 43 tests passed |
| Python Optimizer | 17 tests passed |
| Total Automated Tests | 60 passed |
| API TypeScript Build | Passed |
| Frontend Lint | Passed |
| Frontend Typecheck | Passed |
| Frontend Production Build | Passed |

The Python test run reported two dependency deprecation warnings; these did not cause test failures.

---

## Continuous Integration

RouteSphere uses GitHub Actions to automate quality checks whenever code is pushed or a pull request is opened.

Workflow file:

```text
.github/workflows/ci.yml
```

### CI Jobs

| Job | Checks |
|---|---|
| API | Node setup, PostgreSQL service, dependency installation, TypeScript build, API tests, npm audit |
| Optimizer | Python setup, dependency installation, pytest, route optimization benchmark |
| Web | Node setup, dependency installation, ESLint, TypeScript validation, production build |

### Latest Verified CI Run

**Status: Success**

All three jobs completed successfully:

- API — Passed
- Optimizer — Passed
- Web — Passed

**Commit:** `a14706a`

**Branch:** `main`

**Workflow duration:** 47 seconds

[View Successful GitHub Actions Run](https://github.com/khushbu12121/routesphere/actions/runs/46817994140)

[View CI Workflow](https://github.com/khushbu12121/routesphere/blob/main/.github/workflows/ci.yml)

---

## Architecture and Technical Documentation

Additional engineering documentation is available in the `docs/` directory.

| Document | Description |
|---|---|
| `docs/architecture/ARCHITECTURE.md` | System architecture, database ER diagram, sequence diagrams, data flows, and deployment architecture |
| `docs/INCIDENTS.md` | Incident scenarios, troubleshooting guidance, and recovery notes |
| `api/openapi.yaml` | OpenAPI specification |
| `docs/RouteSphere.postman_collection.json` | API request collection |

The architecture document describes the major service boundaries, database relationships, shipment workflows, route optimization flow, GPS ingestion, and deployment structure.

---

## Security and Reliability

The implementation includes several backend safeguards:

- Password hashing using bcrypt.
- JWT-based authentication.
- Rotating and revocable refresh tokens.
- Role-based route authorization.
- Resource-level access restrictions.
- Input validation using Zod and Pydantic.
- PostgreSQL constraints and transactions.
- Capacity validation during vehicle assignment.
- Shipment lifecycle validation.
- Duplicate GPS event protection.
- Out-of-order event handling.
- Structured error responses.
- Helmet security headers and CORS configuration.
- Request IDs and structured application logging.
- Health and readiness endpoints.

Sensitive configuration is kept in environment files and excluded from version control.

---

## Simulated Integrations

The project intentionally distinguishes simulated integrations from implemented backend functionality.

| Component | Implementation |
|---|---|
| GPS Movement | Simulated location events |
| Tracking Map | Schematic SVG visualization |
| Geocoding | Mock Delhi NCR locality gazetteer |
| Shipping Labels | Mock label provider |
| Email/SMS | Mock notification provider |
| Seed Records | Synthetic logistics data |
| Database Persistence | PostgreSQL implementation |
| Authentication and Authorization | Implemented |
| Shipment Lifecycle | Implemented |
| Dispatch and Capacity Validation | Implemented |
| GPS Event Processing | Implemented |
| ETA Calculation | Implemented with fallback |
| Route Optimization | Python implementation |
| Analytics | Implemented |

This distinction keeps the demonstration transparent and makes it clear which integrations would require external providers in a production environment.

---

## Known Limitations

- The map is schematic rather than a live commercial map.
- GPS positions are simulated; no physical tracking-device feed is connected.
- Geocoding and external shipping label integrations are mocked.
- Email and SMS delivery use a mock provider.
- Route optimization is heuristic-based and does not use live traffic.
- The optimizer does not currently solve global multi-vehicle routing.
- The delay detection job and notification retries run within the API process rather than a dedicated distributed queue.
- No production deployment, custom domain, HTTPS reverse proxy, or production monitoring stack is currently configured.
- No Playwright end-to-end test suite is included.
- Access-token storage and session handling would need further hardening before production use.

---

## Future Improvements

Potential next steps include:

- Integrating a real road-routing and geocoding provider.
- Connecting physical GPS devices or carrier tracking webhooks.
- Introducing Redis and a dedicated background job queue.
- Implementing multi-vehicle route optimization.
- Adding end-to-end browser testing.
- Improving monitoring, alerting, and operational metrics.
- Implementing production deployment with HTTPS.
- Adding automated database backup and restore verification.

---

## Author

**Khushbu Bansal**

B.Tech — Computer Science and Engineering

**Project:** RouteSphere — Fleet, Shipment, Dispatch & Delivery Tracking Platform

**GitHub:** https://github.com/khushbu12121

---

*RouteSphere is an educational engineering project developed for a technical hands-on assessment. It uses synthetic data and simulated external integrations and is not presented as a production-certified logistics system.*