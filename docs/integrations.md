# Integrations

Every external system sits behind a small internal interface (an abstract class injected through NestJS), so it can be switched off, swapped or replaced with a fake in tests. Every integration is **optional**: when it isn't configured, the features that depend on it say so instead of failing or faking results.

| Integration                   | Purpose                                                                                                   | How it's integrated                                                                                                                                                                 |
| ----------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Anthropic Claude**          | Smart and fast tiers for interviews, grading, planning, the agent, code and acceptance reviews            | Official SDK behind an `AiProvider` interface: structured output, streaming, tool use, PDF document input; usage logged per call                                                    |
| **Google Gemini**             | Video transcription, debugging coach                                                                      | Plain REST client with per-model timeouts and an automatic **fallback model** when the primary is overloaded                                                                        |
| **GitHub App**                | Private team repositories, starter files, member access, PR ↔ task linking, CI status, AI review comments | Own REST client: app JWT signed with RS256, **installation tokens cached** until shortly before expiry; signed webhooks (HMAC, constant-time compare, de-duplicated by delivery id) |
| **GitHub OAuth**              | Sign in with GitHub; linking a GitHub account to a profile                                                | Authorization-code flow with PKCE and signed state                                                                                                                                  |
| **Google OAuth**              | Sign in with Google                                                                                       | Same flow; accounts keyed by provider user id                                                                                                                                       |
| **Resend** (SMTP fallback)    | Verification codes, password reset, interview and project notifications                                   | HTTPS API (works where cloud providers block mail ports); falls back to SMTP; with neither configured, messages print to the server log in development                              |
| **Arbeitnow**                 | Job listings                                                                                              | Public API, paginated; responses **validated with zod**, normalised, synced on a schedule                                                                                           |
| **Adzuna**                    | Job listings (more markets)                                                                               | Keyed API, same normalisation; skills extracted and matched against each learner's demonstrated skills                                                                              |
| **YouTube**                   | Lesson videos                                                                                             | IFrame player API in the browser (a small bridge exposes the current time to the AI tutor); oEmbed for titles and metadata                                                          |
| **Managed PostgreSQL**        | Primary database                                                                                          | Pooled connection for the app, direct connection for migrations                                                                                                                     |
| **Let's Encrypt** (via Caddy) | HTTPS certificates                                                                                        | Automatic issuance and renewal                                                                                                                                                      |
| **jsDelivr CDN**              | Python runtime (Pyodide) for in-browser exercises                                                         | Downloaded once by the learner's browser; never runs on the server                                                                                                                  |

## Patterns worth noting

**Validate everything that comes in.** Provider responses (OAuth profiles, job feeds, model output) are parsed with zod before they touch state. A job feed that changes its format fails loudly in the sync job instead of storing bad rows.

**Timeouts on every outbound call.** HTTP calls use `AbortSignal.timeout`; queue jobs retry transient failures with exponential backoff and give up with a visible status.

**Webhooks are at-least-once.** GitHub may redeliver events, so every delivery is recorded under a unique delivery id; a duplicate hits the unique constraint and is acknowledged without being processed twice. Events for repositories that aren't team repositories are ignored.

**Development without public URLs.** In development, GitHub webhooks reach the local API through a relay, which is disabled in production.

**Idempotent external side effects.** The AI code review is stored before it is posted to GitHub and keyed per commit, so a retried job never posts twice or pays for the model twice. Inline comments that GitHub rejects fall back to findings in the review body.

**Fakes for tests.** The E2E suite swaps the Claude provider, Gemini client, GitHub client and mailer for scripted or capturing fakes, so whole workflows (CV screening → interview → team seat, PR → review comment, failed acceptance test → emails) run deterministically. See [testing.md](testing.md).
