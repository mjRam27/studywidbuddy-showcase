# Architecture

## High-level design

StudywidBuddy is a **modular monolith**: one Angular single-page application, one NestJS API process, one PostgreSQL database and one Redis instance. Background workers and the WebSocket server run inside the API process.

```
Browser (Angular SPA)
   │  HTTPS, single origin: static files, REST under /api/v1, WebSockets under /api/socket.io
   ▼
Reverse proxy (automatic TLS) → nginx (static files + /api proxy) → NestJS API ─┬─ PostgreSQL (managed)
                                                                                 ├─ Redis (BullMQ queues)
                                                                                 └─ outbound HTTPS: Claude, Gemini, GitHub,
                                                                                    email, job boards, YouTube metadata
```

Diagram: [../diagrams/system-architecture.md](../diagrams/system-architecture.md).

**Why a monolith:** one deployable is simple to run, debug and test end to end. Strict module boundaries inside it (below) keep domains separate, so extracting a part later (for example, the workers) would not require redesign.

## Repository layout (private repo)

```
apps/web/          Angular 19 application
apps/api/          NestJS 11 API, Prisma schema and migrations, E2E tests
packages/shared/   API contract: TypeScript types, enums, error codes shared by web and API
infrastructure/    Docker Compose files, reverse-proxy config, deploy script, Terraform
.github/workflows/ CI
```

The shared package is the API contract. The API returns exactly these types and the web app consumes them, so a breaking change fails the build where it matters. A unit test also checks that database enums and shared enums stay identical.

## Frontend

- Angular 19 with **standalone components, signals and OnPush** change detection; lazy-loaded routes per feature area.
- `core/` holds app-wide services: a typed API client (all HTTP goes through it), the session service, an HTTP interceptor that refreshes the access token once on a 401 and retries, the realtime client, a Web Speech wrapper, toasts and the product tour.
- Every data screen renders explicit loading, empty, error and success states.
- Two pieces of heavy client-side work run outside the main thread or the server: **learner code** runs in a Web Worker (killed after a timeout; Python via WebAssembly), and **speech recognition/synthesis** uses the browser's Web Speech API.
- A design-token system (light and a designed dark theme), with consistent marking of AI-generated content and status shown with icon + label, never colour alone.

## Backend

- One **Nest module per domain** (26 modules: auth, profiles, skills, courses, enrollments, study, applications, interviews, teams, tasks, planning, pm, chat, realtime, github, acceptance, jobs, debug, contributions…). A module owns its tables; other modules call its service, never its tables.
- **Thin controllers**: DTO validation (whitelisting; unknown fields rejected), then a service call, then a mapped view type. Raw database rows are never returned.
- **Business rules are pure functions** (task state machine, enrollment limits, scoring, interview-flow rules, team selection, track/version rules, acceptance gate, job matching), unit-tested in isolation and called by services with facts gathered under locks.
- **Errors** are domain errors with stable codes from the shared package, turned into one JSON error shape by a global filter; stack traces never leave the server.
- **Configuration** is validated at startup with a zod schema; a missing or half-configured integration stops the API with a clear message instead of failing later.

### A request, end to end

Rate-limit guard → JWT guard (secure by default; public routes are explicitly marked) → role guard → validation pipe → controller → service (transaction, row lock, pure rule) → view type → JSON. See [../diagrams/request-flow.md](../diagrams/request-flow.md).

## Database

- PostgreSQL 17 with Prisma; **63 models**, **21 versioned SQL migrations**. A CI step fails if the schema and the migrations drift apart.
- UUID primary keys; case-insensitive text for emails and usernames; enums for every lifecycle state.
- Separate records for separate concepts (application ≠ interview session ≠ evaluation; role ≠ team member; course ≠ enrollment), so each has its own lifecycle and history.
- Constraints Prisma can't express are hand-written in migrations:
  - **partial unique indexes**: "only one X in state Y" (one active sprint per project, one live application per project, one meeting or acceptance test in progress, one automatic plan per project);
  - **CHECK constraints**: Fibonacci story points, ordered sprint dates, score ranges, no self-dependencies, file-size limits.
- Concurrency control: **row locks** for "count then insert" rules and **conditional updates** for state transitions. See [engineering-decisions.md](engineering-decisions.md).

## Background work

BullMQ on Redis, 7 queues and 15 job types: CV screening, interview evaluation, quiz generation and grading, video transcription, project planning, agent runs, meeting preparation and summaries, PR reviews, job-listing sync, acceptance tests, and 4 scheduled jobs (auto-planning, AI PM scheduling, job sync, acceptance housekeeping).

The pattern: the HTTP request records intent (a row with status `QUEUED`/`GENERATING`), enqueues a job with a **deterministic id**, and returns immediately. The worker claims the row with a conditional update, does the slow work, stores the result and notifies the browser. Transient AI errors retry with exponential backoff; permanent ones fail fast; an exhausted job marks the row failed with a user-facing message and a retry option.

## Realtime

Socket.IO on the API. The access token is verified during the handshake; joining a project room runs the same membership check as the REST endpoints. **All writes go through REST** (validated and stored first); sockets only announce that something changed, and screens refetch. Scheduled screens also poll slowly as a fallback. Presence is kept in memory, which is fine for one instance; scaling out would need the Socket.IO Redis adapter.

## AI layer

All model calls go through one internal interface (`generate`, `generateStructured`, `stream`, `toolCall`) with a Claude adapter, a "disabled" adapter (features report "not configured", nothing is faked) and a scripted adapter for tests. Gemini is used through a separate small client for transcription and the debugging coach. Details: [ai-systems.md](ai-systems.md).

## External integrations

GitHub (App + webhooks + OAuth), Google OAuth, transactional email, two job-board APIs, YouTube, two LLM providers. Each sits behind an internal class so it can be replaced or faked. Details: [integrations.md](integrations.md).

## Authentication

Short-lived JWT access token held in memory; rotating refresh token in an httpOnly, SameSite=Strict cookie with reuse detection; Google and GitHub sign-in with PKCE. Web app and API share one origin, which the cookie design requires. Details: [security.md](security.md).

## Infrastructure and deployment

Terraform provisions a Google Cloud VM, static IP, firewall and a least-privilege service account. Docker Compose runs the reverse proxy (automatic HTTPS), nginx with the built Angular app, the API and Redis; PostgreSQL is managed. The API container applies pending migrations on start. CI runs on GitHub Actions. Details: [deployment.md](deployment.md).

## Discrepancies found between the repository's docs and its code

The private repository's original `ARCHITECTURE.md` was written as a target design at the start of the project. The implementation differs, and this showcase follows the implementation:

| Original design doc says              | Implementation                                                                                    |
| ------------------------------------- | ------------------------------------------------------------------------------------------------- |
| npm workspaces                        | Not used (the dev drive can't hold symlinks); a TypeScript path alias shares the contract package |
| Separate sandbox worker for user code | Not built; exercises run in the learner's browser in a Web Worker                                 |
| pgvector for retrieval (RAG)          | Extension available, but no vector retrieval is implemented                                       |
| Object storage for files              | Not used; CV PDFs (≤ 5 MB) are stored in PostgreSQL                                               |
| Socket.IO Redis adapter               | Not used (single instance)                                                                        |
