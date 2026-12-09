# StudywidBuddy

> **This is a public showcase repository.** StudywidBuddy is a production application whose source code lives in a **private** repository. This repo documents its architecture, engineering decisions, testing and deployment, with a small set of **sanitized excerpts** of the real code. It does not contain the full application, configuration, prompts or any secrets, and it is not meant to be run.

## Overview

StudywidBuddy is a platform for people who want to move from _learning_ a technical skill to _proving_ it and _getting hired for it_. Learners study courses with an AI tutor that follows the video they're watching, then apply to realistic team projects: an AI screens their CV and interviews them by voice. Selected learners join a team whose work is planned and managed by an AI project manager, with a real GitHub repository and AI code review. At the end, an automated "manager test" checks the deliverables and load tests the deployed app. Finally, job listings are matched to the skills each person has actually demonstrated.

## Live Product

**https://swiebee.com** (public beta, live since December 2026).

## Why I Built It

Online courses end with a certificate, but employers want evidence of real work in a team. Getting that evidence usually needs a mentor, an interviewer, a project manager and a code reviewer, which most learners don't have. I wanted to see how far a carefully engineered system could fill those roles with AI, **without letting the AI make decisions it shouldn't**: models suggest and explain, while code, databases and humans decide.

## Main Features

- **AI tutor that follows the video:** answers are grounded in the course outline, the learner's notes and the transcript around the current minute of the video. Works by voice or text.
- **CV screening + live voice interview:** the model reads the PDF CV directly; a spoken interview adapts follow-up questions within code-enforced limits; the final score is computed by code.
- **Explainable team formation:** a deterministic algorithm fills the hardest-to-fill roles first and records the reason for every decision; up to 5 teams can build the same project brief in parallel.
- **Project workspace:** a Kanban board with a task state machine, dependencies (cycle detection), sprints, a burndown chart, realtime team chat and an activity feed.
- **AI project manager agent:** plans the board when a team forms, runs voice/text stand-ups, keeps project memory, and proposes changes that a human must approve.
- **GitHub integration:** a private repo per team, pull requests linked to tasks, tasks blocked from "Done" while CI fails, and an AI code review on every pull request.
- **Manager test (acceptance testing):** when every task is done, an AI review of the deliverables plus a **10,000-request load test** of the team's verified deployment. Failures become fix tasks and alerts; a pass completes the project and opens an AI-led wrap-up meeting.
- **Debugging practice:** 52 multi-file "fix the bugs" exercises in JavaScript, TypeScript and Python, run safely **in the browser** (Web Worker, Python via WebAssembly), with an AI coach.
- **Skill-matched jobs:** listings from official job-board APIs, with a match score that weights proven skills above claimed ones.

## Architecture

A **modular monolith**: an Angular single-page app talks to one NestJS API over REST and WebSockets. The API owns a PostgreSQL database (Prisma), runs background work on Redis-backed BullMQ queues, and reaches external systems (Claude, Gemini, GitHub, email, job boards) only through its own interfaces. Production runs on a Google Cloud VM with Docker Compose behind a reverse proxy with automatic HTTPS, with a managed PostgreSQL database.

→ [docs/architecture.md](docs/architecture.md) · [diagrams/system-architecture.md](diagrams/system-architecture.md)

## Tech Stack

| Area             | Technologies                                                                                                |
| ---------------- | ----------------------------------------------------------------------------------------------------------- |
| Frontend         | Angular 19 (standalone components, signals, OnPush), Angular CDK, CodeMirror 6, Web Workers, Web Speech API |
| Backend          | NestJS 11, TypeScript 5.7, class-validator, zod                                                             |
| Database         | PostgreSQL 17, Prisma 6 (versioned SQL migrations, hand-written constraints)                                |
| AI               | Anthropic Claude (two model tiers), Google Gemini, LangGraph, structured outputs, tool calling              |
| Async / Realtime | Redis, BullMQ (retries, repeat schedules), Socket.IO                                                        |
| Infrastructure   | Docker Compose, Caddy, nginx, Terraform, Google Cloud Compute Engine, managed PostgreSQL (Supabase)         |
| Testing / CI     | Jest, Supertest (E2E against real Postgres + Redis), Karma/Jasmine, GitHub Actions                          |

## Engineering Highlights

- **Race-free business rules.** Rules like "max 4 active courses" or "first come, first served for the last seat" are pure functions, executed under PostgreSQL **row locks** and backed by **partial unique indexes**. E2E tests fire concurrent requests and assert exactly one wins. _Why it matters:_ check-then-act races are the most common correctness bug in web backends.
- **LLM output treated as untrusted input.** Every state-changing AI call uses a zod schema; output is clamped to schema limits, strictly validated, and anything consequential (scores, verdicts) is **computed by code**, never taken from the model. _Why:_ models are probabilistic; hiring and grading decisions must be deterministic and auditable.
- **Human-in-the-loop agent.** The AI project manager runs a bounded tool-calling loop over 10 typed tools with risk levels; anything that changes tasks becomes a proposal that a human approves, then executes with that human's permissions. Every step is persisted. _Why:_ agents need limits and an audit trail to be trusted.
- **Idempotent background work.** Deterministic job ids, conditional status updates to claim work, retry policies split into transient and permanent errors, stuck-job recovery. Webhooks are signature-verified and de-duplicated by delivery id. _Why:_ queues and webhooks deliver at least once.
- **Model routing for cost and latency.** A "fast" tier for conversational, high-volume calls and a "smart" tier for anything that judges people or changes state; a fallback model when the primary one is overloaded; every call logged with tokens, duration and outcome.
- **Parallel AI pipeline with LangGraph.** PR review fans out across diff chunks in parallel, then deterministic code verifies findings against the real diff and computes the verdict.
- **Safe load testing of user-supplied URLs.** Ownership verification plus layered network restrictions so the load tester can't be aimed at internal or third-party systems.
- **Infrastructure as code and CI.** Terraform for the cloud VM, network and identity; GitHub Actions runs format, lint (incl. accessibility rules), type checks, a schema-drift check, all tests and both production builds on every push.

## Selected Code Examples

Short, sanitized excerpts of the real code, each chosen to show one engineering decision → [examples/README.md](examples/README.md)

| Example                                                                    | Shows                                                                     |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [01 Row-locked business rule](examples/01-row-locked-business-rule.ts)     | Transaction + `SELECT … FOR UPDATE` + pure rule                           |
| [02 Refresh-token rotation](examples/02-refresh-token-rotation.ts)         | Rotation with reuse detection, race-safe                                  |
| [03 Structured LLM output](examples/03-structured-llm-output.ts)           | Schema-constrained output, repair, strict validation, code-computed score |
| [04 Agent with approval gates](examples/04-agent-tool-loop.ts)             | Bounded tool-calling loop, risk levels, proposals                         |
| [05 Idempotent queue worker](examples/05-idempotent-queue-worker.ts)       | Retry classification, conditional claim                                   |
| [06 Verified, de-duplicated webhooks](examples/06-webhook-verification.ts) | HMAC on raw body, delivery-id dedupe                                      |
| [07 Parallel review graph](examples/07-langgraph-review-pipeline.ts)       | LangGraph fan-out, deterministic verify step                              |
| [08 Task state machine](examples/08-task-state-machine.ts)                 | Pure rules, cycle detection, fractional ordering                          |
| [09 Concurrency tests](examples/09-concurrency-tests.e2e-spec.ts)          | E2E tests that race real requests                                         |

## Testing

**505 tests of application logic** plus **548 generated content checks** (last full run: 7 December 2026). The logic tests are 338 API unit tests, 109 API end-to-end tests that run through HTTP against real PostgreSQL and Redis (including concurrency tests), and 58 frontend tests in headless Chrome. The content checks prove that every debugging exercise works: the correct code passes and each planted bug fails a test. AI is replaced in E2E tests by a scripted provider whose outputs still pass through the real validation. The load tester has its own tests against a local server. No coverage percentage is claimed because coverage isn't measured.

→ [docs/testing.md](docs/testing.md)

## Security

Short-lived access tokens kept in memory plus rotating refresh tokens in httpOnly cookies with reuse detection; OAuth 2.0 with PKCE for Google and GitHub sign-in; secure-by-default authorization with ownership checks; CSRF and CORS protections; per-route rate limiting; Argon2id passwords; signed webhooks; strict input validation; prompt-injection containment; network restrictions for user-supplied URLs; secrets only in environment variables.

→ [docs/security.md](docs/security.md)

## Deployment

Docker Compose on a single Google Cloud VM provisioned with Terraform: a reverse proxy with automatic Let's Encrypt certificates, nginx serving the Angular build, the NestJS API with in-process workers, and Redis; PostgreSQL is managed (Supabase). Database migrations apply automatically when the API container starts. GitHub Actions runs CI on every push.

→ [docs/deployment.md](docs/deployment.md)

## What I Learned

- **Correctness lives in the database, not just the code.** Row locks, conditional updates and partial unique indexes caught races that application-level checks alone would have missed.
- **Design AI features around what the model must _not_ decide.** Most of the AI work was the deterministic scaffolding: schemas, clamping, code-computed scores, allow-lists, approvals and fallbacks.
- **Test with the real dependency at least once.** A manual run against the real model showed that structured-output limits are only hints, something scripted tests could never reveal; that led to a repair-then-validate step.
- **Security controls need negative tests.** A test that tried to load-test a loopback address exposed a runtime behaviour that bypassed one network check; it was fixed before release.
- **Pick infrastructure for the workload, not the trend.** In-process workers, WebSocket rooms and a same-origin cookie made a single VM a better fit than a serverless platform at this stage, with a documented path to scale.
- **Keep rules pure.** Writing business rules as pure functions made hundreds of unit tests cheap and made services simple.

## Screenshots

See [screenshots/README.md](screenshots/README.md) for the list of screens.

## More

- [PROJECT_FACTS.md](PROJECT_FACTS.md): measured facts about the codebase
- [docs/engineering-decisions.md](docs/engineering-decisions.md) · [docs/ai-systems.md](docs/ai-systems.md) · [docs/integrations.md](docs/integrations.md)
- [diagrams/request-flow.md](diagrams/request-flow.md) · [diagrams/ai-flow.md](diagrams/ai-flow.md)
