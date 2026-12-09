# Testing

## Summary

| Suite                | Tool                                | Tests (last run 2026-12-07)                | What it covers                                                                                                     |
| -------------------- | ----------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| API unit             | Jest                                | 886 (338 logic + 548 content checks)       | Pure business rules, state machines, scoring, AI output repair, prompt escaping, parsers, every debugging exercise |
| API end-to-end       | Jest + Supertest + Socket.IO client | 109                                        | Whole workflows against the real app, a real PostgreSQL database and Redis                                         |
| Web unit / component | Karma + Jasmine (headless Chrome)   | 58                                         | Auth interceptor and guards, speech wrapper, video bridge, interview and team-selection screens                    |
| **Total**            |                                     | **1,053** (505 logic + 548 content checks) |                                                                                                                    |

Test files: 32 API unit spec files, 17 API E2E spec files and 15 web spec files. Coverage percentage is `Not reliably measurable from repository` (coverage isn't collected in CI).

## Strategy

**1. Pure rules, tested exhaustively.** Business rules live in small functions with no I/O, such as the task state machine, enrollment limits, interview flow, score weights, seat rules for team versions, acceptance-test thresholds, plan validation and cycle detection. They get dense unit tests, including edge cases.

**2. Real database for everything else.** E2E tests boot the full NestJS app (same bootstrap as production: global pipes, filters, guards, cookies) against a dedicated PostgreSQL test database and Redis. A global setup applies migrations. Nothing in the data layer is mocked, so row locks, partial unique indexes and CHECK constraints are exercised for real.

**3. Fakes only at the system boundary.** External services are replaced through their internal interfaces:

| Real                  | In tests                                                                                                                                             |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude (`AiProvider`) | A **scripted provider**: tests queue the exact outputs (or errors) the "model" returns, and the real validation, scoring and persistence run on them |
| Gemini client         | A fake chat client                                                                                                                                   |
| GitHub client         | A fake client that records repos, comments and reviews                                                                                               |
| Email                 | A capturing mailer, so tests can read verification codes and reset links                                                                             |

This means tests can cover AI edge cases that are hard to provoke with a real model: invalid output, out-of-range scores, refusals, timeouts, tool calls for unknown tools or other projects' data.

**4. Concurrency tests.** Races are tested by firing requests simultaneously with `Promise.all` and asserting exactly one winner:

- three enrollments race for a learner's last free course slot → one `201`, two `409`, and exactly four active enrollments in the database;
- two refreshes with the same refresh token → one `200`, one `401` (and the token family is revoked);
- applications to the same track at the same time → only one live application, enforced by a partial unique index.

See [../examples/09-concurrency-tests.e2e-spec.ts](../examples/09-concurrency-tests.e2e-spec.ts).

**5. Content is tested like code.** Each of the 52 debugging exercises (92 language variants: JavaScript for all, TypeScript and Python for 20) is written as correct code plus bug patches. A test runs every variant in Node (TypeScript transpiled, Python via WebAssembly in the test runner) and proves the correct version passes all its tests and **each bug alone fails at least one**. Same idea for the project catalogue: the catalogue syncs into the database idempotently and is checked by tests.

## Representative end-to-end scenarios

- Registration, login without revealing which field was wrong, email verification codes, password reset that signs out other sessions, admin promotion only after verification.
- CV screening → booking → a scripted multi-turn voice interview → evaluation → seat assignment; rejections with feedback and course recommendations; reapply rules.
- Team versions: seat on CV match, start a full team, open the next version, one version per person.
- Workspace: privacy to active members, task numbering, the board state machine and dependencies, sprints with carry-over, AI plans applied and invalid plans rejected.
- AI project manager: check-ins with personal questions, summaries into memory and chat, follow-up agent runs; task creation **only when a member approves, as that member**; per-project memory.
- GitHub: OAuth account linking with signed state; forged or unsigned webhooks rejected; PR linked to a task, moved to review, "done" gated on CI.
- AI code review: once per commit, draft handling, inline-comment fallback, nothing-to-review skip, failure and re-run permissions.
- Manager test: board filled when the team forms; gate rules; deployment verified by token before any traffic; failure → fix tasks and alerts; pass → project complete and wrap-up meeting.
- Realtime: chat and presence pushed only to members; sockets without a valid token refused.
- AI disabled: every AI feature reports "not configured" instead of faking output.

## Continuous integration

GitHub Actions on every push and pull request:

1. **Lint & format:** Prettier check, ESLint (including Angular template accessibility rules).
2. **API:** typecheck → create test and shadow databases → **migration drift check** (the schema and migrations must match) → migrations apply cleanly → unit + E2E tests against real PostgreSQL and Redis service containers → build.
3. **Web:** typecheck → Karma tests in headless Chrome → production build.

## Gaps (honest)

- No browser end-to-end suite (Playwright/Cypress); the UI is verified manually and with component tests.
- No coverage reporting.
- No automated tests against the real AI providers in CI (cost and non-determinism); real-model behaviour was checked manually, which is how the "limits are only hints" issue was found and fixed.
- No load test of the platform itself (the load tester is a product feature that tests _teams'_ deployments).
