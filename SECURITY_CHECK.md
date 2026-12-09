# Security check

A pre-publication scan of every file in this showcase. Date: 2026-12-09.

**Result: nothing sensitive found.** A few items are deliberately public and listed under "Reviewed and kept". Re-run the checks below after any edit.

## Files scanned (26)

`README.md`, `PROJECT_FACTS.md`, `RECRUITER_REVIEW.md`, `SECURITY_CHECK.md`, `.prettierrc.json`,
`docs/` (architecture, engineering-decisions, ai-systems, testing, security, deployment, integrations),
`diagrams/` (system-architecture, request-flow, ai-flow),
`examples/` (README + 9 excerpts),
`screenshots/README.md`.

## What was checked

| Check                               | Method                                                                                                                                 | Result                                                                                                 |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| API keys and tokens                 | Pattern search for Anthropic, Google, GitHub token prefixes, private-key headers, `key=`/`secret=`/`password=` assignments             | None                                                                                                   |
| Credentials and connection strings  | Search for `postgres://`, `postgresql://`, `redis://`, database-pooler hostnames                                                       | None                                                                                                   |
| Email addresses                     | Search for `name@domain` patterns                                                                                                      | None                                                                                                   |
| IP addresses                        | IPv4 pattern search                                                                                                                    | None                                                                                                   |
| URLs                                | Extracted every `http(s)://` URL                                                                                                       | Only the public product domain                                                                         |
| Environment variable names          | Extracted every `UPPER_SNAKE_CASE` token and reviewed each                                                                             | Only code constants and enum values (e.g. `MAX_AGENT_STEPS`, `NEEDS_APPROVAL`); no configuration names |
| Infrastructure identifiers          | Search for cloud project / VM names, regions and zones, machine types, mail subdomains, state buckets, OS-login users                  | None                                                                                                   |
| Cookie and header names             | Search for the application's own cookie and CSRF header names                                                                          | None (only GitHub's public webhook header names appear, in example 06)                                 |
| Personal data                       | Search for the author's and team account names, demo/admin account addresses, demo password                                            | None                                                                                                   |
| Admin and testing bypasses          | Search for bypass function names, routes and descriptions                                                                              | None; examples say only that admin-only paths were removed                                             |
| Prompts                             | Every prompt and prompt builder in the excerpts replaced with `'…'`; docs describe prompt structure only (data fencing), never wording | None                                                                                                   |
| Model identifiers and configuration | Search for model ids and provider configuration                                                                                        | None; models are described by tier ("smart" / "fast") only                                             |
| Private user or customer data       | Manual read of every file                                                                                                              | None; there is no user data anywhere                                                                   |
| Code examples                       | Each excerpt compared with its source; header lists what was removed                                                                   | Sanitized as stated                                                                                    |

## Reviewed and kept (intentionally public)

| Item                                                                                                | Why it is acceptable                                                                                                                                 |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| The product domain (`swiebee.com`)                                                                  | Public live product; the point of the showcase                                                                                                       |
| Vendor names (Google Cloud, Supabase, Anthropic, Gemini, Resend, Caddy, Let's Encrypt, job boards)  | Technology choices, not access details. Optional: replace "Supabase" with "managed PostgreSQL" if you prefer not to name the database host           |
| Public API paths in examples (e.g. `/api/v1/enrollments`, `/api/v1/auth/refresh`, `github/webhook`) | Visible to anyone using the live web app; every route is authenticated or signature-verified                                                         |
| GitHub's webhook header names (`x-hub-signature-256` etc.)                                          | Public GitHub documentation                                                                                                                          |
| Security design (token lifetimes, rotation, Argon2id, PKCE, HMAC, rate-limit _tiers_)               | Standard, well-documented controls; describing them doesn't weaken them. Exact rate-limit numbers, cookie/header names and configuration are omitted |
| Load-tester SSRF description ("resolved addresses checked at connection time", no redirects)        | Describes the defence at a high level; no allow/deny lists or address ranges are published                                                           |
| "What I learned" note about a fixed load-tester check                                               | The issue was fixed before release and the note gives no exploit detail                                                                              |
| First-boot script description (Docker, swap, app user, read-only deploy key)                        | Generic provisioning steps; no key material, user names or repository addresses                                                                      |
| Code thresholds (score weights, pass marks, limits like 8 agent steps)                              | Product rules, not secrets; knowing them doesn't let anyone bypass server-side enforcement                                                           |

## Flagged for the owner (not included in any file)

- Operational details of the current beta environment were **deliberately left out** of every document. Decide privately whether anything about the environment needs changing before the showcase goes public; see the hand-over notes.
- Screenshots don't exist yet. When you add them, apply the "Must never appear" list in [screenshots/README.md](screenshots/README.md) and look at every image at full size.

## Commands to re-run before publishing

From the showcase root, in Git Bash:

```bash
# secrets, connection strings, emails, IPs
grep -rnE -i "sk-ant|AIza|ghp_|gho_|github_pat|-----BEGIN|password\s*[:=]|secret\s*[:=]|api[_-]?key\s*[:=]|postgres(ql)?://|redis://|@[a-z0-9-]+\.(com|local|io|dev)|[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}" .

# every URL (should list only the public domain)
grep -rnoE "https?://[^ )\`'\"]+" . | sort -u

# configuration-style names (should list only code constants)
grep -rnoE "\b[A-Z][A-Z0-9]+_[A-Z0-9_]{2,}\b" . | awk -F: '{print $3}' | sort -u
```

Also run a secret scanner (for example `gitleaks detect --no-git -s .`) once before the first push.
