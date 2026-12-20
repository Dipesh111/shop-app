# Architecture

PNG copies of every diagram are in `docs/diagrams/` (Mermaid sources next to them; GitHub renders the blocks below).

## 1. System under test

Seven small Node services behind a gateway. Synchronous calls use REST, business events use Kafka (one topic per bounded context, 5 in total), each service owns a Postgres schema, and every hop emits a span keyed by a correlation id.

```mermaid
flowchart TB
  B[Browser UI] --> GW
  PW[Playwright tests] -->|UI + API| GW
  subgraph VM["Free cloud VM - Docker Compose"]
    GW[gateway :8080<br/>UI + REST + JWT]
    subgraph SVC["Business services"]
      direction LR
      AU[auth]
      OR[order]
      IN[inventory]
      PA[payment]
      NO[notification]
    end
    GW -->|REST + correlation id| SVC
    OR -->|REST price lookup| IN
    OR ==>|OrderCreated| IN
    IN ==>|StockReserved| PA
    PA ==>|PaymentProcessed / Failed| OR
    IN ==>|StockRejected| OR
    OR ==>|OrderConfirmed / Cancelled| NO
    KAFKA[(Kafka: orders, inventory,<br/>payments, notifications, trace)]
    PG[(Postgres<br/>one schema per service)]
    TR[trace-service]
    JG[Jaeger optional]
    SVC -. events .- KAFKA
    SVC --> PG
    SVC -. spans .-> KAFKA
    KAFKA -->|trace.events| TR
    TR --> PG
    TR -. OTLP .-> JG
  end
  PW -. DB queries .-> PG
  PW -. consume events .-> KAFKA
  PW -. GET /api/traces .-> TR
```

| Component | Responsibility | Data |
|---|---|---|
| gateway | Serves the UI, validates JWT, routes REST, aggregates health | - |
| auth | Login, password hashing, locked accounts | `auth.users` |
| inventory | Catalogue, stock reservation, compensation | `inventory.products`, `inventory.reservations` |
| order | Creates orders, settles them from payment/stock events | `orders.orders` |
| payment | Simulated card gateway (decline cards by last 4 digits) | `payments.payments` |
| notification | Email notification record per order outcome | `notifications.notifications` |
| trace | Collects spans from `trace.events`, serves `/api/traces/:id`, optional OTLP export | `tracing.spans` |

## 2. Order flow (saga with compensation)

```mermaid
sequenceDiagram
  autonumber
  actor U as User / Playwright
  participant G as gateway
  participant O as order-service
  participant I as inventory-service
  participant P as payment-service
  participant N as notification-service
  participant T as trace-service
  U->>G: POST /api/orders (JWT)
  G->>O: forward + x-correlation-id
  O->>I: GET /products/sku (REST)
  I-->>O: price
  O-->>U: 201 PENDING
  O-)I: OrderCreated (orders.events)
  alt stock available
    I-)P: StockReserved (inventory.events)
    alt card ok
      P-)O: PaymentProcessed (payments.events)
      O-)N: OrderConfirmed (orders.events)
      Note over O: status CONFIRMED
    else card declined
      P-)O: PaymentFailed
      P-)I: PaymentFailed
      I-)I: StockReleased (compensation)
      O-)N: OrderCancelled (card_declined)
    end
  else out of stock
    I-)O: StockRejected
    O-)N: OrderCancelled (out_of_stock)
  end
  N-)N: NotificationSent
  Note over G,N: every hop publishes a span to trace.events
  N-->>T: spans collected per correlation id
  U->>G: GET /api/traces/correlationId
  G->>T: ordered spans
  T-->>U: whole journey
```

Three outcomes are covered by tests: confirmed, payment declined (stock released), out of stock (payment never attempted).

## 3. Test framework

```mermaid
flowchart TB
  subgraph Tests["tests/ - 52 numbered cases (TC-xxx-nn)"]
    UI[ui + e2e]
    API[api]
    INT[integration: trace, Kafka, OTel]
    DB[db]
  end
  subgraph Fx["src/fixtures - dependency injection"]
    PG[Page objects]
    AC[API clients: Auth, Shop, Trace]
    DBC[ShopDb]
    KP[KafkaProbe]
  end
  CFG[env + cloud config<br/>global warm-up]
  Tests --> Fx
  Fx --> CFG
  PG --> SUT
  AC --> SUT
  DBC --> PGDB[(Postgres)]
  KP --> KAFKA[(Kafka)]
  SUT[Deployed shop :8080]
  CFG --> RUN{Where?}
  RUN --> L[Local + docker compose]
  RUN --> J[Jenkins]
  RUN --> GH[GitHub Actions]
  RUN --> C[BrowserStack / LambdaTest]
```

Principles: tests never construct clients themselves (fixtures do); one layer per concern (page objects, API clients, DB queries, Kafka probe); async flows are asserted with polling, never fixed sleeps; the same specs run on every target by switching `TEST_ENV` / `CLOUD_PROVIDER`.

## 4. CI/CD and execution targets

```mermaid
flowchart LR
  D[Push to GitHub] --> CI[CI: typecheck, syntax,<br/>full stack on runner, tests]
  CI --> M{main?}
  M -- yes --> DEP[SSH deploy to free VM<br/>update.sh]
  DEP --> SM[Smoke tests vs live URL]
  SM --> R[(Reports + traces)]
  JK[Jenkins job<br/>TEST_ENV local or qa] --> R
  JK -. cloud grid .-> CL[BrowserStack / LambdaTest]
```

| Target | How | Stack comes from |
|---|---|---|
| Laptop | `npm run stack:up && npm run test:local` | docker compose on the laptop |
| GitHub Actions CI | automatic on PR | docker compose on the runner |
| GitHub Actions deploy | push to `main` | free VM (redeployed by SSH) |
| Jenkins | `TEST_ENV=local` or `qa` | agent (local) or the free VM (qa) |
| BrowserStack / LambdaTest | `EXECUTION=browserstack` | free VM (must be public) |
