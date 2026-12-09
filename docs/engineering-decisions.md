# Engineering decisions

Eight decisions that shaped the codebase, each visible in the implementation.

## 1. Enforce business rules in the database as well as the code

**Problem**
Rules like "at most 4 active courses", "first come, first served for the last seat in a role" and "only one acceptance test at a time" are _check-then-act_ operations. Two concurrent requests can both pass the check and both act.

**Approach**

- Rules are **pure functions** (facts in, decision or domain error out).
- The service runs them inside a transaction that first takes a **row lock** on the parent row (`SELECT … FOR UPDATE` on the user, role, track or project), which serialises concurrent requests for the same parent.
- State transitions use **conditional updates** (`UPDATE … WHERE status = 'QUEUED'`) and check the affected-row count.
- **Partial unique indexes** and **CHECK constraints** back everything up in PostgreSQL.

**Why**
Each layer catches what the previous one misses: a logic bug, a race, or a code path that forgot the rule. E2E tests fire simultaneous requests and assert that exactly one succeeds.

**Trade-off**
Hand-written SQL in migrations (Prisma can't express partial indexes), so a drift check was added to CI. Row locks serialise work per parent row; fine at this scale, and the lock scope is deliberately narrow.

## 2. Treat LLM output as untrusted input

**Problem**
Model output can be malformed, out of range, inconsistent or influenced by prompt injection, yet some of it drives hiring decisions, grades and project state.

**Approach**

- Every state-changing call uses a zod schema with provider-side structured output.
- Output is **repaired to the schema's limits** (strings truncated, arrays trimmed, numbers clamped), then **strictly validated**. Limits are only hints to the model; this was discovered with a real-model test.
- Consequential values are **computed by code**: weighted overall scores, pass/fail thresholds, review verdicts, load-test verdicts.
- References are **allow-listed** (role keys, lesson ids, file lines in a diff); unknown ones are dropped.
- Database CHECK constraints enforce ranges regardless of the source.

**Why**
Decisions become deterministic, explainable and auditable, and an injected instruction has very little to act on.

**Trade-off**
More code around every AI call, and some model "intelligence" is discarded on purpose (e.g. its own overall score).

## 3. A bounded, human-in-the-loop agent instead of free-form automation

**Problem**
An AI project manager is useful only if it can act, but an agent that changes a team's tasks on its own is risky and hard to trust.

**Approach**

- A tool-calling loop with hard limits on steps, tool calls and proposals per run, plus a daily run limit.
- 10 typed tools over the existing domain services, each with a zod input schema and a **risk level**: reads run immediately; low-risk writes (its own memory, chat posts, comments) run and are logged; task creation and changes are stored as **proposals**.
- A proposal runs only when a team member approves it, **as that member**, through the same service and permission checks as a human action.
- Every run, step, tool call and result is persisted and shown to the team. Invalid calls are recorded and fed back to the model so it can correct itself.

**Why**
Useful autonomy with a full audit trail and humans in control of anything consequential.

**Trade-off**
Slower than full autonomy: proposals wait for a person. One deliberate exception: when a team first forms, the agent's initial board plan is applied automatically, after structural validation, so the team never starts on an empty board.

## 4. Queues with idempotent workers for all slow work

**Problem**
AI calls take seconds to minutes; HTTP requests shouldn't wait. Queues and webhooks deliver _at least once_, so work can run twice.

**Approach**

- Requests record intent (a row with a pending status) and enqueue a BullMQ job with a **deterministic job id**, so duplicate submissions collapse.
- Workers **claim** the row with a conditional update; late or duplicate jobs exit quietly.
- Errors are classified: transient (provider busy, invalid output) retry with exponential backoff; permanent (fatal, refused) fail at once. An exhausted job marks the row failed with a plain message and a retry option.
- Where a retry would be harmful (an acceptance test would resend 10,000 requests), the job gets one attempt, and a scheduled job recovers tests stuck by a restart.

**Why**
Fast responses, no duplicate side effects, and failures that are visible to users instead of endless spinners.

**Trade-off**
More states per entity and more scheduled housekeeping. Workers run in the API process for simplicity, so they share its resources.

## 5. One internal interface per external system

**Problem**
Vendor SDKs spread through a codebase make it hard to switch providers, control cost or test without the network.

**Approach**
An `AiProvider` interface (`generate`, `generateStructured`, `stream`, `toolCall`) with a Claude adapter, a disabled adapter (features report "not configured"; nothing is ever faked in production) and a scripted adapter for tests. The same idea applies to email, the GitHub client and the Gemini client. Requests name a **tier** ("fast" or "smart"), and the adapter maps it to a model; every call is logged with tokens, duration and outcome.

**Why**
Swappable providers, cost-aware routing in one place, and an E2E suite that runs whole AI workflows deterministically while still exercising real validation.

**Trade-off**
The abstraction has to keep up with provider features (structured output, tool use, document inputs).

## 6. Same-origin web app with in-memory access tokens and rotating cookies

**Problem**
Tokens in `localStorage` are exposed to XSS; cookie-only auth invites CSRF.

**Approach**
A 15-minute access token kept only in memory and sent as a bearer header; a refresh token in an httpOnly, Secure, SameSite=Strict cookie scoped to the auth routes, rotated on every use with **family-based reuse detection**. The web app and API share one origin. The client makes one shared refresh for concurrent 401s.

**Why**
XSS can't read a long-lived credential; CSRF can't use the cookie; a stolen refresh token used twice revokes the session family.

**Trade-off**
The single-origin requirement shaped the deployment (a proxy in front of both) and ruled out some hosting options. The client needed careful single-flight refresh logic.

## 7. A single VM with Docker Compose rather than serverless

**Problem**
Choose hosting for an app with in-process queue workers, scheduled jobs, WebSocket rooms and a same-origin cookie.

**Approach**
One Google Cloud VM provisioned with Terraform, running Docker Compose: reverse proxy with automatic HTTPS, nginx serving the frontend and proxying the API (including WebSockets), the API and Redis. PostgreSQL is managed. Migrations apply on API start.

**Why**
Serverless containers throttle CPU between requests and scale instances in and out, which breaks long-lived workers, scheduled jobs and in-memory socket rooms unless you add always-on CPU, a Socket.IO Redis adapter and managed Redis. A small VM is simpler and much cheaper at beta scale.

**Trade-off**
A single point of failure and manual deploys. Data stays safe in the managed database, and the VM is reproducible from Terraform. The path to scale (Redis adapter, separate worker process, more instances) is known.

## 8. Run untrusted learner code in the browser, not on the server

**Problem**
Debugging exercises need to execute arbitrary learner code in three languages, and a hardened server-side sandbox is significant work.

**Approach**
Code runs in a **Web Worker** in the learner's own browser, terminated after a timeout; TypeScript is transpiled in the browser; Python runs on CPython compiled to WebAssembly, downloaded once. Each exercise is authored as correct code plus bug patches, and a test suite proves every exercise (correct code passes; each bug alone fails a test).

**Why**
Zero server risk and zero compute cost; the worst a learner's code can do is hang its own worker, which is killed.

**Trade-off**
Results are computed client-side, so they're trusted. That's acceptable for practice but not for grading; a server-side sandbox is planned for that.
