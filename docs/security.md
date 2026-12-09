# Security

A high-level overview of the security design. Configuration names, production values and low-level details are intentionally left out.

## Authentication

- **Passwords** are hashed with Argon2id. Login never reveals whether the email or the password was wrong, and unknown emails still cost one hash verification, so response timing doesn't reveal which accounts exist.
- **Short-lived access tokens** (15 minutes) are held **only in memory** by the web app and sent as a bearer header, never in `localStorage`.
- **Refresh tokens** are random, stored **hashed**, kept in an httpOnly, Secure, SameSite=Strict cookie scoped to the auth routes, and **rotated on every use**. Re-using an already-rotated token is treated as theft and **revokes the whole token family**. Two concurrent refreshes with the same token can't both win (a conditional update; covered by a concurrency test). See [../examples/02-refresh-token-rotation.ts](../examples/02-refresh-token-rotation.ts).
- **CSRF:** only the two endpoints that read the cookie accept it, and they also require a custom header, which a cross-site page can't send without a CORS preflight that the origin allow-list rejects. All other routes ignore cookies.
- **Email verification and password reset:** single-use links stored hashed, and 6-digit codes that expire quickly, are stored as a keyed hash, allow a few attempts only (counted atomically _before_ checking) and are invalidated when a newer code is issued. Reset answers the same way for every failure, signs out every session and invalidates other reset codes.
- **Sign in with Google / GitHub:** authorization-code flow with **PKCE** and a state nonce in a short-lived signed cookie. Accounts are linked by the provider's **user id**, never by email alone, and only provider-verified emails can link or create an account. Unconfirmed password accounts are protected against pre-hijacking: the real owner signing in with a provider takes over and old sessions are revoked.

## Authorization

- A **global guard** authenticates every route unless it is explicitly marked public.
- **Ownership checks live in services**, not controllers. Another user's private resource returns **404**, not 403, so its existence isn't leaked.
- Team workspaces (board, chat, meetings, agent, GitHub data) are visible only to active team members, and the same check applies to **WebSocket rooms**: sockets authenticate with the access token, and room joins are checked against membership.
- Privileged operations (catalogue management, team formation, early project reviews) require an admin role that is assigned in the database only and **can't be set through the API**.
- Profile visibility is enforced on the server; client-side route guards only decide which screen to show.

## Input validation and output shaping

- Every request body is a DTO validated with class-validator; unknown fields are **rejected**, which blocks mass assignment (e.g. sending a role).
- All database access is parameterised (Prisma; the few raw queries use tagged templates).
- Responses are **mapped view types** from the shared contract package, never raw database rows, so hashes and internal fields never leave the service layer.
- One exception filter shapes every error as `{ error: { code, message, details? } }`; stack traces are logged on the server only.
- Angular escapes all interpolation; user content is never rendered with `innerHTML`.

## Uploads

CV uploads are limited in size and **checked by their content (magic bytes)**, not by the file name or the declared type. Files are stored in the database and served only to their owner and authorised reviewers.

## Webhooks and outbound requests

- GitHub webhooks are verified with an **HMAC-SHA256 signature over the raw request body**, compared in **constant time**. Deliveries are **de-duplicated** by their delivery id (a unique constraint), and events for unknown repositories are ignored. See [../examples/06-webhook-verification.ts](../examples/06-webhook-verification.ts).
- The **load tester** sends traffic to user-supplied URLs, so it is guarded against SSRF: it only targets deployments the team has proven it owns, re-checks ownership right before the test, refuses private and internal network destinations (checked on the resolved addresses at connection time, so DNS tricks don't bypass it), and doesn't follow redirects.
- OAuth "return to" paths are restricted to the same application.

## Abuse limits

- Rate limits per client IP: a general default, stricter limits on login, registration, verification and reset, and the strictest on "forgot password" and "resend code".
- AI-triggering actions have their own limits (daily agent runs, one acceptance test per day, reapply cooldowns), and applying to projects, which triggers paid AI work, requires a verified email.

## AI-specific safeguards

- **All model output is untrusted:** validated with zod, repaired to schema limits, scores and verdicts **computed by code**, references allow-listed, database CHECK constraints as a final guard.
- **Prompt injection:** user-written text is escaped and fenced as data; the AI agent can only use typed tools scoped to its own project; anything that changes tasks needs human approval and then runs with the approver's permissions.
- Prompts and model outputs are **not logged**; only usage metadata (model, tokens, duration, outcome) is.

## Transport and headers

- HTTPS everywhere, with automatic certificates and HSTS at the edge proxy.
- Helmet security headers on the API; `nosniff` and a strict referrer policy on static files; CORS restricted to the application origin.
- The proxy chain is configured so rate limiting sees the real client address, not the proxy's.

## Secrets

- Secrets are provided only as environment variables, validated at boot with a zod schema. The API **refuses to start** with a missing or too-short signing secret.
- Environment files, Terraform variable files and private keys are git-ignored and never committed. The GitHub App private key lives outside the repository.

## Known limitations

- Single VM: no WAF or DDoS protection beyond the provider defaults and rate limits.
- Rate limiting is per instance (in memory); scaling out would need a shared store.
- Debugging-exercise results are computed in the learner's browser and trusted; acceptable for practice, not for grading.
- No formal penetration test has been carried out.
