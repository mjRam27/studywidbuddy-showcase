# Critical review (from the point of view of a senior engineer)

A deliberately critical read of this showcase, as a senior engineer hiring for a backend, full-stack or AI engineering role might see it. It is meant to show where the evidence is strong and where it is thin.

## 1. The five strongest engineering signals

1. **Correctness under concurrency is designed and tested, not assumed.** Pure rules, row locks, conditional updates and partial unique indexes, with E2E tests that race real requests against a real database ([example 01](examples/01-row-locked-business-rule.ts), [example 09](examples/09-concurrency-tests.e2e-spec.ts)). Most portfolio projects never get this far.
2. **AI is boxed in by deterministic code.** Schemas, repair-then-validate, code-computed scores, allow-listed references, CHECK constraints, typed error classes driving retry behaviour ([example 03](examples/03-structured-llm-output.ts)). The repair step came from a real problem found against the real model, which is a credible story.
3. **The agent has real limits and an audit trail.** Step, call and proposal limits; risk levels; proposals executed as the approving human; failures fed back to the model ([example 04](examples/04-agent-tool-loop.ts)). This is the right instinct for agentic systems.
4. **At-least-once thinking everywhere.** Deterministic job ids, conditional claims, classified retries, webhook de-duplication, reviews stored before posting ([examples 05](examples/05-idempotent-queue-worker.ts), [06](examples/06-webhook-verification.ts), [07](examples/07-langgraph-review-pipeline.ts)).
5. **It is actually deployed.** Terraform, Docker Compose, automatic HTTPS, migrations on start, CI with a schema-drift check, and a live URL. The infrastructure choice (VM over serverless) is argued from the workload, not fashion.

## 2. Evidence of production-quality thinking

- Fail-closed defaults: global auth guard, webhooks rejected without a configured secret, boot refuses weak secrets, AI features report "not configured" rather than faking output.
- Error contract: typed domain errors with machine-readable codes and details; 404 instead of 403 for other users' resources.
- Operational details that only show up after running something: proxy hop count for rate limiting, swap for the frontend build, idempotent first-boot script, secrets kept out of Terraform state, stuck-job recovery after restarts.
- Honest scoping: unbuilt features are labelled in the product and listed as not built in [PROJECT_FACTS.md](PROJECT_FACTS.md); discrepancies between the private design docs and the implementation are flagged in [docs/architecture.md](docs/architecture.md).

## 3. Evidence of backend / full-stack skill

- Backend: NestJS module boundaries, DTO validation with mass-assignment protection, Prisma with hand-written SQL constraints, BullMQ, Socket.IO with authenticated rooms, OAuth with PKCE, refresh-token rotation, HMAC webhooks, a GitHub App client with cached installation tokens.
- Full-stack: an Angular 19 app with signals and OnPush, Web Workers running user code (including Python via WebAssembly), the Web Speech API with typing fallbacks, a shared contract package between frontend and backend.
- **Weaker evidence:** almost no frontend code is shown. A frontend-focused reviewer has only screenshots (not yet added) and one paragraph to go on.

## 4. Evidence of AI / LLM engineering

- Two providers behind one interface, tier routing, structured output, tool calling, PDF document input, a LangGraph pipeline with fan-out, fallback models, per-call usage logging, prompt-injection containment.
- Clear separation of what the model proposes from what code decides ([diagrams/ai-flow.md](diagrams/ai-flow.md)).
- **Gaps a reviewer will notice:** no evaluation harness (no offline test set measuring interview-scoring or review quality), no RAG or embeddings (a deliberate choice, but it means retrieval skills aren't demonstrated), no cost numbers (`Not reliably measurable from repository`), and prompts aren't shown, so prompt-engineering skill must be taken on trust.

## 5. Evidence of testing / reliability

- 505 tests of application logic plus 548 content checks, with E2E suites that use a real database and fakes only at the system boundary, plus a scripted AI provider that still exercises real validation.
- **The headline number needs its breakdown:** 548 of the 886 API unit tests are generated checks for the debugging-exercise content (every exercise variant and every bug). They are legitimate tests, but they test _content_, not application logic. The showcase now reports "505 logic tests + 548 content checks" rather than a single "1,053 tests"; keep it that way on the CV too.
- No browser E2E suite, no coverage measurement, no load testing of the platform itself, no monitoring or alerting in production. Reliability claims rest on design and tests, not on operational data.

## 6. What an interviewer would inspect first

1. **The row-lock + concurrency-test pair** (examples 01 and 09): can the candidate explain why `FOR UPDATE` on the _user_ row is enough, what isolation level is in use, and what the partial index adds?
2. **The structured-output pipeline** (example 03): why repair before validating? What happens if repair hides a genuinely bad answer (e.g. a truncated summary)?
3. **The agent loop** (example 04): how is a proposal kept from going stale between proposal and approval? What stops prompt injection through task text?
4. **The SSRF defences in the load tester:** a high-risk feature, so expect deep questions here.
5. **The single-VM decision:** what breaks first under load, and what is the migration path?
6. **Authorship:** a reviewer will ask how much of this one person wrote and designed in the time between the first commit (October 2026) and launch (December 2026), and how AI coding tools were used. Have a clear, honest answer ready.

## 7. What could look weak or unclear

- **The code can't be verified.** The source is private and the excerpts don't run. Every claim depends on trust in nine files and the documents. This is the biggest weakness of the showcase.
- **Breadth over depth.** Learning, interviews, teams, a workspace, an agent, GitHub, code review, acceptance tests, debugging practice and jobs: a skeptical reader may wonder whether each part is production-grade or demo-grade, and the live beta has no usage numbers to answer that.
- **No users, no metrics.** No latency, error-rate, cost or adoption data is published (`Not reliably measurable from repository`).
- **Several milestones are open** (sandbox for acceptance tests, Study Buddy matching, direct messages, calls, certificates). The product vision is larger than what is built, which is fine as long as the docs stay this explicit.
- **Single point of failure, manual deploys, no observability stack.**
- **Client-trusted exercise results** are fine for practice, but a reviewer may ask about it.
- **No screenshots yet**, so the README is all text.

## 8. What to improve before making this public

Must do:

1. **Add the screenshots** listed in [screenshots/README.md](screenshots/README.md), with personal data blurred.
2. **Use the same test breakdown everywhere** (CV, portfolio site, LinkedIn): "505 logic tests + 548 content checks", as this showcase now does (see section 5).
3. **Re-run the security checks** in [SECURITY_CHECK.md](SECURITY_CHECK.md) after any edit, and read every file once yourself.
4. **Decide what to say about authorship and AI-assisted development**, and be consistent across the README, CV and interviews.

Should do:

5. Add a 2–3 minute **demo video or GIF** (voice interview → team board → agent proposal → manager test). It does more than any document.
6. Publish a few **operational numbers** once they can be measured (p95 API latency, AI cost per interview, uptime), or leave them out entirely as now.
7. Add one **small runnable piece**, for example the pure rule modules (`task-rules`, scoring, `coerceToSchema`) with their unit tests, so a reviewer can run _something_.
8. Show **one frontend excerpt** (e.g. the single-flight token refresh interceptor or the Web Worker runner protocol) to balance the backend focus.
9. Add a short **"limitations and trade-offs"** section to the README linking to the honest gaps already listed in the docs.
