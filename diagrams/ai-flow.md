# AI flow

## 1. Every structured AI call

```mermaid
flowchart LR
    trigger[User action or scheduled job] --> svc[Domain service]
    svc --> ctx[Build context from the database<br/>deterministic: snapshot, transcript window,<br/>tasks, PRs — no vector retrieval]
    ctx --> esc[Escape user-written text<br/>and fence it as data]
    esc --> route{Tier}
    route -- conversational / high volume --> fast[Fast model]
    route -- judges people / changes state --> smart[Smart model]
    fast --> out[JSON constrained by a schema]
    smart --> out
    out --> repair[Repair to schema limits<br/>truncate · trim · clamp]
    repair --> validate{Strict zod validation}
    validate -- invalid --> retry[Transient error:<br/>retry with backoff]
    validate -- valid --> code[Deterministic code decides<br/>scores · verdicts · allow-lists]
    code --> persist[(PostgreSQL<br/>+ CHECK constraints)]
    persist --> notify[Socket event / email]
    smart -. every call .-> log[(Usage log:<br/>model · tokens · duration · outcome)]
    fast -. every call .-> log
```

## 2. The AI project manager agent (tool calling with approval gates)

```mermaid
sequenceDiagram
    autonumber
    participant T as Trigger<br/>(member or meeting summary)
    participant R as Agent run (worker)
    participant M as Model (tool calling)
    participant G as Tool registry
    participant DB as PostgreSQL
    actor H as Team member

    T->>R: Run queued
    R->>DB: Claim run (QUEUED → RUNNING)
    loop up to a fixed step limit
        R->>M: Project snapshot + memory + history + tool definitions
        M-->>R: Text and/or tool calls
        alt no tool calls
            R->>DB: Store final summary, stop
        else for each tool call (capped per run)
            R->>G: Known tool? Input valid (zod)? References inside this project?
            alt invalid
                G-->>R: Error, fed back to the model
            else READ
                G->>DB: Query
                G-->>R: Result, fed back
            else LOW-RISK WRITE (memory, chat post, comment)
                G->>DB: Execute + audit
                G-->>R: Result, fed back
            else NEEDS APPROVAL (create / change tasks)
                G->>DB: Store as PROPOSED
                G-->>R: "Waiting for approval, not done yet"
            end
        end
        R->>DB: Persist step, calls and results
    end
    H->>DB: Approve proposal in the UI
    DB->>G: Execute with the approver's identity and permissions
```

## 3. Acceptance ("manager test") pipeline

```mermaid
flowchart TB
    gate{All tasks done?<br/>none running? daily limit?} -- no --> closed[Button disabled with the reason]
    gate -- yes --> q[Queue one job, single attempt]
    q --> own[Re-verify deployment ownership]
    own --> load[Load test: 10,000 requests, 50 concurrent<br/>pass = ≤ 1% errors and p95 ≤ 1.5 s<br/>verdict computed by code]
    load --> review[Smart model reviews deliverables vs tasks,<br/>pull requests, CI and code reviews<br/>schema-validated verdict + gaps]
    review --> decide{Any findings?}
    decide -- yes --> fail[Fix tasks at the top of the board<br/>chat post · email to every member · live update]
    decide -- no --> pass[Project marked complete<br/>AI closing talk, template fallback if the model fails<br/>wrap-up meeting · emails]
```

## Probabilistic vs deterministic

| The model proposes (probabilistic)          | Code decides (deterministic)                                                      |
| ------------------------------------------- | --------------------------------------------------------------------------------- |
| Interview sub-scores, CV sub-scores         | Weighted overall score, pass/fail thresholds, seat assignment                     |
| Next interview move                         | Follow-up limits, when the interview may or must end                              |
| Project plan (tasks, sprints, dependencies) | Plan validation: real roles, existing dependencies, no cycles                     |
| Agent tool calls                            | Which tools exist, input validation, project scoping, approval gates, step limits |
| Code-review findings                        | Findings on lines not in the diff dropped; verdict from severities                |
| Acceptance review gaps                      | Load-test verdict; "fulfilled" downgraded if gaps are listed; fix-task creation   |
| Explanations, summaries, closing talk       | (Not consequential; fall back to templates when the model fails)                  |
