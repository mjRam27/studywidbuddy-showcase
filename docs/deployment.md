# Deployment

StudywidBuddy has run as a **live beta since 2026-12-03** at https://swiebee.com. This page explains how it runs, without addresses, credentials or network configuration.

## Topology

```
Internet ─► edge proxy (HTTPS, automatic certificates, HSTS, alias redirects)
              └─► web container (nginx: Angular build + /api and WebSocket proxy)
                    └─► api container (NestJS REST + Socket.IO + BullMQ workers)
                          ├─► redis container (queues; persistent volume)
                          └─► managed PostgreSQL (outside the VM)
```

Everything except the database runs on **one Google Cloud Compute Engine VM** (a small general-purpose machine) with **Docker Compose**. Containers restart automatically and have health checks.

## Infrastructure as code

**Terraform** creates the machine and its network edge:

- reusable modules for a **GCP VM** and an equivalent **AWS VM** with the same inputs and outputs, so moving clouds is a variable change, not a rewrite;
- a static IP and a firewall that exposes only web ports; administrative access goes through the cloud provider's identity-aware tunnelling rather than open SSH;
- remote Terraform state in a versioned bucket; the provider version is pinned;
- one **idempotent first-boot script** for both clouds: installs Docker, adds swap (the Angular production build needs more memory than the VM has at peak), creates an app user and a read-only deploy key.

**Secrets never pass through Terraform**, because they would end up in the state file. They are copied to the VM once, by hand.

## Containers

| Container  | Image / build                                | Notes                                                                                             |
| ---------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Edge proxy | Caddy                                        | Automatic Let's Encrypt certificates and renewal, HSTS, redirects extra hostnames to the main one |
| web        | Multi-stage: Node builds Angular → nginx     | Serves the SPA with SPA fallback, proxies `/api` including WebSocket upgrades, security headers   |
| api        | Multi-stage: Node 22 Alpine, dev deps pruned | Runs as a non-root user; **applies pending migrations, syncs the project catalogue, then starts** |
| redis      | Redis 7 Alpine                               | BullMQ queues only; health-checked; data on a volume                                              |

The API image compiles the shared contract package into its output, so no workspace tooling is needed at runtime.

## Release process

Deploys are **manual and scripted**. On the VM, one script:

1. fast-forward pulls the deployed branch (`main`);
2. rebuilds images and recreates only the containers whose image or configuration changed;
3. prunes old images so the disk doesn't fill up;
4. prints the container status.

On start, the API container runs `prisma migrate deploy` (forward-only, idempotent), then an **idempotent catalogue sync** (skills and the 60 project tracks defined in code), then the server. A health endpoint confirms the release.

**Before** anything reaches `main`, GitHub Actions runs lint and formatting, typecheck, the migration drift check, a clean migration apply, all unit and E2E tests against real PostgreSQL and Redis, and both production builds. See [testing.md](testing.md).

## Configuration

- All configuration comes from environment variables, **validated at boot with a zod schema**; the API refuses to start if required values are missing or too weak.
- Optional integrations (AI providers, GitHub App, Google/GitHub sign-in, email, job feeds) are **off unless configured**, and the features that need them say "not configured" instead of failing or faking.
- API docs (Swagger) are disabled in production.
- The number of proxy hops is configured explicitly so rate limits see the real client address.

## Why a VM and not serverless

The API process holds long-lived work: BullMQ workers, repeating scheduled jobs (agent ticks, plan ticks, stuck-test recovery, job-feed sync) and Socket.IO rooms. Serverless containers throttle CPU between requests and scale instances in and out, which breaks all three unless you pay for always-on CPU, add a Socket.IO Redis adapter and a managed Redis. The refresh cookie also requires the web app and API on one origin. A single small VM is simpler and costs a fraction of that at beta scale. More in [engineering-decisions.md](engineering-decisions.md#7-a-single-vm-with-docker-compose-rather-than-serverless).

## Operations

| Concern    | Approach                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------- |
| Logs       | Container logs (structured Nest logger); AI calls logged with usage metadata in the database   |
| Backups    | Managed PostgreSQL backups; Redis holds only the job queue; certificates are re-issued if lost |
| Recovery   | Rebuild the VM from Terraform, copy configuration, run the deploy script                       |
| Email      | Transactional email provider over HTTPS (works even where cloud providers block mail ports)    |
| Monitoring | Container health checks and a health endpoint. No external monitoring or alerting yet          |

## Limitations and next steps

- Single VM: a single point of failure, and no zero-downtime deploys (containers are recreated in place).
- Deploys are manual; continuous deployment from CI is a natural next step.
- No external uptime monitoring, metrics or error tracking yet.
- Scaling out requires a Socket.IO Redis adapter, a shared rate-limit store and a separate worker process. The design keeps these changes small (workers only depend on PostgreSQL and Redis; sockets carry no authoritative state).
