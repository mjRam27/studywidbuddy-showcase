# Project facts

Measured from the private production repository on 9 December 2026 (commit after the "manager test" release). Counts exclude `node_modules`, build output and the design-prototype folder.

## Size

| Measure                                                  | Value                                                                                                |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| TypeScript, total tracked                                | ~59,100 lines                                                                                        |
| – API application code (`apps/api/src`, excl. tests)     | ~28,900 lines (incl. ~7,900 lines of exercise content and ~2,100 lines of project-catalogue content) |
| – Web application code (`apps/web/src`, excl. tests)     | ~18,200 lines                                                                                        |
| – Test code (`*.spec.ts`, `*.e2e-spec.ts`, test helpers) | ~7,700 lines in spec files, plus E2E harness and fakes                                               |
| CSS                                                      | ~7,500 lines                                                                                         |
| SQL (migrations)                                         | ~1,800 lines                                                                                         |
| Prisma schema                                            | ~1,600 lines                                                                                         |
| Terraform (HCL)                                          | ~550 lines                                                                                           |
| Time span                                                | First commit 14 Oct 2026 → live beta 3 Dec 2026                                                      |

## Stack versions

| Component | Version                                        |
| --------- | ---------------------------------------------- |
| Frontend  | Angular 19.2                                   |
| Backend   | NestJS 11                                      |
| Language  | TypeScript 5.7                                 |
| Runtime   | Node.js 22 (containers and CI)                 |
| ORM       | Prisma 6.19                                    |
| Database  | PostgreSQL 17                                  |
| Queue     | BullMQ 5 on Redis 7                            |
| Realtime  | Socket.IO 4.8                                  |
| AI SDKs   | Anthropic SDK; LangGraph 1.4; Gemini over REST |

## Structure

| Measure                       | Value                                                                                                      |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Database models               | 63                                                                                                         |
| Migrations                    | 21                                                                                                         |
| Backend Nest modules          | 26                                                                                                         |
| Frontend feature areas        | 12 (auth, onboarding, home, learning, study, debug, projects, workspace, profile, jobs, settings, landing) |
| Background queues / job types | 7 queues, 15 job types (incl. 4 scheduled/repeating jobs)                                                  |
| Realtime event types          | 7 (chat, typing, presence, meeting, agent, GitHub, manager-test updates)                                   |
| Shared API-contract package   | Yes (`packages/shared`: types, enums, error codes used by both apps)                                       |

## Content

| Measure                    | Value                                                           |
| -------------------------- | --------------------------------------------------------------- |
| Project briefs ("tracks")  | 60, in 10 areas; up to 5 parallel teams each                    |
| Lessons with curated video | 89                                                              |
| Debug exercises            | 52 (JS all; TS + Python for 20), proven by 548 automated checks |

## Tests (last full run: 7 Dec 2026)

| Suite               | Count                                                    | Type                                                                                                    |
| ------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| API unit            | 886 (338 logic + 548 exercise-content checks)            | Pure business rules, AI-output handling, load-test logic; content checks prove every debugging exercise |
| API end-to-end      | 109                                                      | HTTP → NestJS → real PostgreSQL + Redis + queue workers; includes concurrency tests                     |
| Web                 | 58                                                       | Karma + Jasmine in headless Chrome                                                                      |
| **Total**           | **1,053** (505 logic + 548 content checks)               |                                                                                                         |
| Coverage percentage | Not reliably measurable from repository (not configured) |

## AI

| Measure                 | Value                                                                                                                                                                                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LLM providers           | 2 (Anthropic Claude, Google Gemini)                                                                                                                                                                                                               |
| Model tiers             | Claude "smart" and "fast" tiers + Gemini primary/fallback                                                                                                                                                                                         |
| Agents                  | 1 tool-calling agent (AI project manager) with 10 tools (5 read, 3 low-risk write, 2 approval-gated)                                                                                                                                              |
| Multi-step AI pipelines | 1 LangGraph graph (PR code review, parallel fan-out)                                                                                                                                                                                              |
| AI features             | CV screening, voice interview (plan, turns, evaluation), AI tutor, spoken quiz generation + grading, video transcription, debug coach, project planning, agent runs, meetings (questions + summaries), PR review, acceptance review, wrap-up talk |
| Retrieval / RAG         | Not used. Context is assembled deterministically from the database (e.g. transcript window around the current video time).                                                                                                                        |
| AI usage logging        | Yes, every call (purpose, model, tokens, duration, outcome); prompts and outputs are not stored                                                                                                                                                   |

## Integrations (application level)

9: Anthropic, Google Gemini, GitHub App (REST API + webhooks), GitHub OAuth (sign-in), Google OAuth (sign-in), Resend (email, with SMTP fallback), Arbeitnow (jobs), Adzuna (jobs), YouTube (embed + oEmbed metadata). Plus a CDN for the in-browser Python runtime.

## Infrastructure and delivery

| Item             | Value                                                                                                                                                                                        |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloud            | Google Cloud Compute Engine (one VM), provisioned with Terraform                                                                                                                             |
| Containers       | Docker Compose: reverse proxy (Caddy), nginx + Angular build, NestJS API, Redis                                                                                                              |
| Database hosting | Managed PostgreSQL (Supabase)                                                                                                                                                                |
| HTTPS            | Automatic Let's Encrypt certificates via Caddy; HSTS                                                                                                                                         |
| CI               | GitHub Actions: format, lint (incl. Angular template accessibility), type checks, schema-drift check, migrations, all tests with Postgres + Redis service containers, both production builds |
| CD               | Manual: a deploy script on the VM (pull, rebuild changed images, restart; migrations apply on API start)                                                                                     |
| Monitoring       | Container health checks and rotated logs; no external monitoring/alerting yet                                                                                                                |
| Public domain    | swiebee.com                                                                                                                                                                                  |

## Architecture patterns

Modular monolith · shared contract package · pure-function business rules · row locks + conditional updates + partial unique indexes · idempotent background jobs with deterministic ids · repeating "tick" jobs for scheduled work · REST for writes, WebSockets for notifications only · provider interfaces for every external system (swappable, fakeable) · human-in-the-loop agent with persisted audit trail · code-computed scores around probabilistic AI.

## Security features

Access token in memory (15 min) + rotating refresh token in an httpOnly, SameSite=Strict cookie with reuse detection · OAuth 2.0 with PKCE and state · Argon2id · hashed email codes with attempt limits · global auth guard (secure by default) · ownership checks returning 404 · mass-assignment protection · per-route rate limiting aware of proxies · signed and de-duplicated webhooks · prompt-injection containment · SSRF restrictions for user-supplied URLs · secrets only in environment variables, validated at startup.

## Not built yet (so not claimed anywhere in this showcase)

Server-side code sandbox, Study Buddy matching, direct messages, live audio/video calls, certificates, automated deployment (CD), multi-instance scaling.
