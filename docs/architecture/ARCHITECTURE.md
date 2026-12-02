# RouteSphere — System Architecture & Technical Design

## 1. Architecture Overview

RouteSphere is a modular logistics and fleet management platform designed to manage shipment creation, dispatch operations, route optimization, vehicle allocation, GPS tracking, delivery confirmation, and operational analytics.

The system follows a service-oriented architecture with clearly separated responsibilities:

- **Next.js:** Frontend application and user interface.
- **Express.js:** Primary business API and owner of persistent application data.
- **FastAPI:** Stateless computation service for route optimization, ETA calculation, GPS simulation, and fleet analytics.
- **PostgreSQL:** Central system of record for all application data.
- **Docker Compose:** Local container orchestration for the application services.

The Express API is the only service that directly reads and writes application data in PostgreSQL. The FastAPI service performs computations and returns results to Express without maintaining its own persistent database.

---

## 2. System Architecture Diagram

This diagram illustrates the major application components and their communication paths.

```mermaid
flowchart TB
    USER["Users<br/>Admin · Dispatcher · Driver<br/>Warehouse · Customer"]

    subgraph FRONTEND["Frontend Layer"]
        WEB["Next.js 16<br/>React · TypeScript · Tailwind CSS<br/>TanStack Query · Recharts"]
    end

    subgraph BACKEND["Business API Layer"]
        API["Express.js API<br/>TypeScript · REST · JWT"]

        subgraph MODULES["API Modules"]
            AUTH["Authentication & RBAC"]
            SHIP["Shipment Management"]
            DISPATCH["Dispatch & Assignments"]
            FLEET["Fleet & Driver Management"]
            TRACK["GPS Tracking & Ingestion"]
            ROUTES["Route Planning"]
            ANALYTICS["Analytics & Notifications"]
        end

        SERVICES["Business Services<br/>State Machine · Dispatch · Tracking<br/>ETA · Access Control · Notifier"]

        JOB["Background Delay Detection Job<br/>60-second interval"]
    end

    subgraph COMPUTE["Computation Layer"]
        PY["FastAPI Optimizer<br/>Python · Pydantic"]

        OPT["Route Optimization"]
        ETA["ETA Calculation"]
        SIM["GPS Simulation"]
        REPORT["Fleet Movement Analytics"]
    end

    subgraph DATA["Persistence Layer"]
        DB[("PostgreSQL 16<br/>System of Record")]
    end

    MOCK["Mock External Providers<br/>Geocoder · Shipping Label<br/>Email / SMS"]

    USER --> WEB
    WEB -->|"REST API + JWT"| API

    API --> MODULES
    MODULES --> SERVICES
    SERVICES --> DB
    JOB --> DB

    SERVICES <-->|"HTTP requests / responses"| PY
    PY --> OPT
    PY --> ETA
    PY --> SIM
    PY --> REPORT

    SERVICES --> MOCK

    style DB fill:#dbeafe,stroke:#2563eb,color:#172554
    style API fill:#dcfce7,stroke:#16a34a,color:#14532d
    style PY fill:#fef3c7,stroke:#d97706,color:#78350f
```

### Component Responsibilities

| Component | Responsibility |
|---|---|
| Next.js Frontend | User interface, dashboards, forms, shipment tracking and role-specific views |
| Express API | Authentication, authorization, validation, business rules and database operations |
| FastAPI Optimizer | Route optimization, ETA computation, GPS simulation and fleet analytics |
| PostgreSQL | Persistent storage and transactional consistency |
| Background Job | Periodic shipment delay detection |
| Mock Providers | Simulated geocoding, shipping labels and external notifications |

---

## 3. Service Boundaries & Data Ownership

The application uses explicit service boundaries to prevent duplicated business logic and inconsistent data.

### Next.js Frontend
- Responsible for presentation and user interactions.
- Communicates with the Express API using REST endpoints.
- Uses JWT-based authentication.
- Displays information based on the authenticated user's role.
- Does not access PostgreSQL directly.

### Express API
- Acts as the primary business service.
- Owns all persistent application data.
- Performs server-side validation and authorization.
- Executes database transactions.
- Controls shipment lifecycle transitions.
- Handles GPS event ingestion and notification creation.
- Communicates with FastAPI for computation requests.

### FastAPI Optimizer
- Provides stateless computational functionality.
- Receives coordinates, time windows and other required inputs.
- Calculates optimized stop sequences and ETAs.
- Generates simulated GPS events.
- Produces fleet movement analytics.
- Does not connect directly to PostgreSQL.

### PostgreSQL
- Acts as the authoritative system of record.
- Stores users, shipments, vehicles, assignments, routes, tracking events and operational records.
- Enforces relational constraints and indexes.
- Supports transactional business operations.

**Data ownership rule:** Express is the only application service that directly writes to PostgreSQL. FastAPI returns computation results, and Express decides whether and how those results are persisted.

---

## 4. Database Entity Relationship Diagram

The following ER diagram is derived from `api/db/migrations/001_init.sql`.

It represents the actual foreign-key relationships and cardinalities defined by the database schema.

```mermaid
erDiagram
    users ||--o| drivers : "driver profile"
    users ||--o{ refresh_tokens : "owns tokens"
    users ||--o{ shipments : "customer"
    users ||--o{ route_plans : "created by"
    users ||--o{ shipment_assignments : "assigned by"
    users ||--o{ shipment_status_history : "changed by"
    users ||--o{ delivery_proofs : "captured by"
    users ||--o{ maintenance_records : "created by"
    users o|--o{ notifications : "receives"
    users o|--o{ activity_log : "actor"

    warehouses ||--o{ shipments : "origin warehouse"
    warehouses o|--o{ vehicles : "home warehouse"

    shipments ||--o{ shipment_assignments : "assignment history"
    shipments ||--o{ stops : "pickup and delivery"
    shipments ||--o{ gps_events : "location history"
    shipments ||--o{ shipment_status_history : "status timeline"
    shipments ||--o| delivery_proofs : "delivery proof"
    shipments o|--o{ notifications : "related notification"

    drivers ||--o{ shipment_assignments : "assigned driver"
    drivers o|--o{ route_plans : "assigned driver"

    vehicles ||--o{ shipment_assignments : "assigned vehicle"
    vehicles ||--o{ route_plans : "planned vehicle"
    vehicles o|--o{ gps_events : "location source"
    vehicles ||--o{ maintenance_records : "maintenance"

    route_plans o|--o{ stops : "ordered stops"
```

### Database Tables

| Table | Purpose |
|---|---|
| users | User accounts and roles |
| refresh_tokens | Hashed refresh tokens and revocation |
| warehouses | Warehouse locations and coordinates |
| vehicles | Vehicle information, capacity and availability |
| drivers | Driver profiles linked to user accounts |
| shipments | Shipment details, lifecycle and current tracking projection |
| shipment_assignments | Driver and vehicle assignment history |
| route_plans | Optimized vehicle route plans |
| stops | Pickup and delivery stops |
| gps_events | GPS event history and ingestion metadata |
| shipment_status_history | Shipment lifecycle history |
| delivery_proofs | Delivery confirmation records |
| maintenance_records | Vehicle maintenance scheduling and history |
| notifications | In-app notification records |
| activity_log | Operational audit trail |

**Database integrity and concurrency controls:**

- Primary keys identify individual records.
- Foreign keys enforce relational integrity.
- CHECK constraints validate roles, statuses, coordinates and numeric values.
- `UNIQUE (shipment_id, event_id)` prevents duplicate GPS event insertion.
- A partial unique index ensures that a shipment has at most one active assignment.
- `UNIQUE (shipment_id)` ensures at most one delivery proof per shipment.
- Transactions protect multi-step dispatch and delivery operations.
- Row-level locking and optimistic version checks help prevent conflicting updates.

---

## 5. Shipment Dispatch & Delivery Sequence Diagram

This diagram describes the operational lifecycle from shipment assignment to delivery confirmation.

```mermaid
sequenceDiagram
    autonumber

    actor Dispatcher
    participant UI as Next.js Frontend
    participant API as Express API
    participant DB as PostgreSQL
    participant PY as FastAPI Optimizer
    actor Driver

    Dispatcher->>UI: Select shipment, driver and vehicle
    UI->>API: POST /shipments/:id/assign

    API->>DB: Begin transaction
    API->>DB: Lock shipment, driver and vehicle
    API->>DB: Validate capacity, availability and version

    API->>DB: Insert shipment assignment
    API->>DB: Update shipment status
    API->>DB: Record status history and activity
    API->>DB: Create notifications
    API->>DB: Commit transaction

    API->>PY: Request ETA calculation
    PY-->>API: Return calculated ETA
    API-->>UI: Assignment confirmation

    Driver->>UI: Start delivery activity
    UI->>API: POST /tracking/simulate

    API->>PY: Request simulated GPS fixes
    PY-->>API: Return GPS events

    loop For each GPS event
        API->>API: Validate and deduplicate event
        API->>API: Check event ordering and plausibility
        API->>DB: Store GPS event
        API->>DB: Update latest shipment position
    end

    API-->>UI: Updated tracking information

    Driver->>UI: Submit delivery proof
    UI->>API: POST /shipments/:id/proof

    API->>DB: Begin transaction
    API->>DB: Insert delivery proof
    API->>DB: Update shipment status to delivered
    API->>DB: Complete associated stops
    API->>DB: Release active assignment
    API->>DB: Create customer notification
    API->>DB: Commit transaction

    API-->>UI: Delivery confirmation
    UI-->>Dispatcher: Updated shipment status
```

---

## 6. Route Optimization Data Flow

The route optimization process separates business validation and persistence from computational logic.

```mermaid
flowchart TD
    A["Dispatcher selects shipments and vehicle"]
    B["Next.js sends route planning request"]
    C["Express validates request and permissions"]
    D["Express loads shipment, stop and vehicle data"]
    E["Prepare coordinates, capacities and time windows"]
    F["Send computation request to FastAPI"]
    G["Validate optimizer input using Pydantic"]
    H["Nearest-neighbor route construction"]
    I["2-opt route improvement"]
    J["Calculate distance, duration and load"]
    K["Return optimized stop sequence and warnings"]
    L["Express validates computation result"]
    M["Persist route plan and stop ordering"]
    N["Return optimized route to frontend"]
    O["Display planned route on dispatch board"]

    A --> B --> C --> D --> E --> F
    F --> G --> H --> I --> J --> K
    K --> L --> M --> N --> O
```

### Route Optimization Responsibilities

**Express API**
- Validates shipment and vehicle information.
- Checks authorization and operational constraints.
- Prepares optimizer input.
- Persists route plan results.
- Returns route information to the frontend.

**FastAPI**
- Validates incoming computation requests.
- Generates an optimized stop sequence.
- Applies route-improvement heuristics.
- Calculates route distance and estimated duration.
- Returns warnings and optimization results.

The optimizer is stateless. The Express API remains responsible for authoritative business decisions and persistence.

---

## 7. GPS Tracking & Event Ingestion Flow

RouteSphere supports simulated GPS movement and a shared ingestion path for GPS events.

```mermaid
flowchart TD
    A["GPS Device or Simulator"]
    B["Express Tracking Endpoint"]
    C["Validate GPS Event"]
    D["Check Event ID and Shipment"]
    E{"Duplicate Event?"}
    F["Ignore Duplicate"]
    G{"Event is Out of Order?"}
    H["Mark Out-of-Order Event"]
    I["Check Coordinate and Plausibility"]
    J{"Valid Event?"}
    K["Reject Invalid Fix"]
    L["Persist GPS Event"]
    M["Update Latest Shipment Position"]
    N["Refresh Tracking and ETA Data"]
    O["Frontend Displays Tracking Information"]

    A --> B --> C --> D --> E
    E -->|Yes| F
    E -->|No| G
    G -->|Yes| H
    G -->|No| I
    H --> I
    I --> J
    J -->|No| K
    J -->|Yes| L
    L --> M --> N --> O
```

### Tracking Design Considerations

- Every GPS event has an event identifier.
- Duplicate events are prevented using a unique database constraint.
- Recorded timestamps are used to handle out-of-order events.
- Invalid or implausible location updates are rejected.
- The latest shipment position is maintained separately from historical GPS events.
- Customers receive restricted tracking visibility and do not access the complete internal GPS history.

---

## 8. Deployment Architecture

RouteSphere uses Docker Compose to run its application services locally.

```mermaid
flowchart TB
    subgraph HOST["Local Host / Docker Environment"]
        subgraph COMPOSE["Docker Compose Network"]
            WEB["Web Container<br/>Next.js :3000"]
            API["API Container<br/>Express :4000"]
            PY["Optimizer Container<br/>FastAPI :8000"]
            DB[("PostgreSQL Container<br/>:5432")]
        end
    end

    BROWSER["Browser"]

    BROWSER -->|"Host port 3006"| WEB
    WEB -->|"API requests"| API
    API -->|"Database connection"| DB
    API -->|"HTTP computation requests"| PY

    WEB -. "Host port 3006" .-> BROWSER
    API -. "Host port 4006" .-> BROWSER
    PY -. "Host port 8006" .-> BROWSER
    DB -. "Host port 5439" .-> BROWSER
```

### Container Port Mapping

| Service | Container Port | Host Port |
|---|---:|---:|
| Next.js Web | 3000 | 3006 |
| Express API | 4000 | 4006 |
| FastAPI Optimizer | 8000 | 8006 |
| PostgreSQL | 5432 | 5439 |

Docker Compose provides service startup, networking and health-check configuration.

The host port mapping allows local access to the services during development and testing.

---

## 9. API Communication & Error Handling

The frontend communicates with the Express API using REST endpoints.

The Express API communicates with FastAPI over HTTP for computational operations.

### Communication Principles

- JWT-based authentication for protected API requests.
- Role-based access control for operational resources.
- Server-side request validation.
- Consistent API response and error handling.
- Request IDs and structured logging for observability.
- Pagination and filtering for collection endpoints.
- Database transactions for critical multi-step operations.
- Timeouts and retry handling for optimizer communication.
- Local ETA fallback when the optimizer is unavailable, as implemented in the application.

FastAPI is treated as a computation dependency rather than an independent data owner.

---

## 10. Security Architecture

RouteSphere applies security controls at the API, authentication and database layers.

| Security Area | Implementation |
|---|---|
| Authentication | JWT access tokens |
| Session Management | Rotating, revocable refresh tokens |
| Password Security | bcrypt password hashing |
| Authorization | Role-based access control |
| Input Validation | Zod in Express and Pydantic in FastAPI |
| Database Integrity | Primary keys, foreign keys and CHECK constraints |
| Assignment Concurrency | Transactions, row locking and version checks |
| GPS Idempotency | Unique shipment and event identifier |
| Auditability | Activity log and shipment status history |
| Configuration Security | Environment-based secrets |

Sensitive credentials and secret keys must be supplied through environment configuration rather than committed to source control.

---

## 11. Reliability & Operational Design

The application includes several mechanisms to improve operational reliability.

- Health and readiness endpoints for service availability checks.
- Structured logging and request correlation.
- Graceful API shutdown.
- Database transactions for critical workflows.
- Idempotent GPS event ingestion.
- Retry handling for external notification operations.
- Optimizer request timeouts and retry handling.
- Background delay detection.
- Shipment status history for lifecycle traceability.
- Audit logs for operational activity.

These mechanisms help the system handle duplicate events, conflicting assignments, temporary service failures and operational errors.

---

## 12. Design Decisions & Trade-offs

| Design Decision | Reason |
|---|---|
| Express owns all persistent data | Maintains a single authoritative data source |
| FastAPI is stateless | Separates computational workloads from business operations |
| PostgreSQL is the system of record | Provides relational integrity and transactional consistency |
| Hand-written SQL | Allows explicit control over row locking, partial indexes and transactions |
| Docker Compose | Provides a reproducible local multi-service environment |
| Simulated GPS | Enables tracking demonstrations without requiring physical GPS hardware |
| Mock external providers | Allows workflow testing without external service dependencies |
| Modular Express services | Keeps business logic separated by domain |

---

## 13. Architecture Summary

RouteSphere follows a modular architecture in which the frontend, business API, computation service and persistence layer have clearly defined responsibilities.

The Next.js frontend provides role-specific operational interfaces. Express handles authentication, authorization, business workflows and persistent data operations. FastAPI provides stateless route optimization, ETA calculations and tracking computations. PostgreSQL maintains the authoritative application records.

This separation supports maintainability, data consistency, operational visibility and future extensibility while keeping the MVP architecture practical and manageable.
