# System architecture

High-level components only. Hostnames, addresses and credentials are intentionally omitted.

```mermaid
flowchart TB
    user([Learner / team member / admin])

    subgraph browser[Browser]
        spa[Angular 19 SPA<br/>signals · OnPush · lazy routes]
        worker[Web Worker<br/>runs learner code; Python via WebAssembly]
        speech[Web Speech API<br/>voice in / voice out]
    end

    subgraph vm[Cloud VM · Docker Compose · provisioned with Terraform]
        proxy[Reverse proxy<br/>automatic HTTPS, HSTS, redirects]
        nginx[nginx<br/>static Angular build + /api proxy incl. WebSockets]
        subgraph api[NestJS API · modular monolith]
            rest[REST /api/v1<br/>guards · validation · services]
            ws[Socket.IO gateway<br/>authenticated rooms]
            workers[BullMQ workers<br/>AI jobs · reviews · acceptance tests · syncs]
            ailayer[AI provider interface<br/>tiers · validation · usage log]
        end
        redis[(Redis<br/>queues)]
    end

    db[(Managed PostgreSQL)]

    subgraph ext[External services]
        claude[Anthropic Claude]
        gemini[Google Gemini]
        github[GitHub App · webhooks · OAuth]
        google[Google OAuth]
        mail[Transactional email]
        jobs[Job-board APIs]
        yt[YouTube]
    end

    user --> spa
    spa --- worker
    spa --- speech
    spa -- HTTPS --> proxy --> nginx --> rest
    nginx -. WebSocket .-> ws
    rest --> db
    rest --> redis
    workers --> redis
    workers --> db
    rest --> ailayer
    workers --> ailayer
    ailayer --> claude
    ailayer --> gemini
    workers --> github
    github -- signed webhooks --> rest
    rest --> google
    rest --> mail
    workers --> mail
    workers --> jobs
    spa -. embedded player .-> yt
```

## Notes

- **One origin.** The browser only talks to one hostname. Static files, REST and WebSockets are routed by path, which the refresh-cookie design requires (see [../docs/security.md](../docs/security.md)).
- **Workers live in the API process.** They only depend on PostgreSQL and Redis, so they could move to a separate process without code changes.
- **Sockets never carry authoritative state.** Writes go through REST; sockets announce changes.
- **Every external system is behind an internal interface**, which is how the test suite replaces Claude, Gemini, GitHub and email with fakes.
