# Request flow: from a voice interview to a seat on a team

This feature exercises most of the system: REST, file upload, queues, AI with validation, code-computed scores, a row-locked seat assignment, email and state machines.

```mermaid
sequenceDiagram
    autonumber
    actor C as Candidate
    participant W as Angular app
    participant A as NestJS API
    participant DB as PostgreSQL
    participant Q as Redis / BullMQ
    participant K as Worker
    participant M as Claude

    C->>W: Apply with a PDF CV
    W->>A: POST application (multipart)
    A->>A: Auth guard, DTO validation,<br/>verified email, file type by magic bytes
    A->>DB: Insert application + CV<br/>(partial unique index: one live application per project)
    A->>Q: Enqueue CV screening (deterministic job id)
    A-->>W: 201 SUBMITTED

    Q->>K: CV screening job
    K->>DB: Claim (conditional status update)
    K->>M: PDF as a document + rubric<br/>(structured output, smart tier)
    M-->>K: Sub-scores + feedback (JSON)
    K->>K: Repair to schema limits → strict validation<br/>→ ATS score computed by code
    alt score ≥ threshold
        K->>DB: Application → INTERVIEW_PENDING
    else below
        K->>DB: REJECTED + feedback + courses for the skill gaps
    end
    K-->>C: Email notification

    C->>W: Book a slot, start the voice interview
    loop Each spoken answer (browser speech-to-text)
        W->>A: POST turn
        A->>M: Next move (fast tier)
        M-->>A: FOLLOW_UP / NEXT_TOPIC / CLOSE
        A->>A: Code rules normalise the move<br/>(follow-up limit, min/max answers, time cap)
        A-->>W: Next question (spoken by the browser)
    end

    A->>Q: Enqueue evaluation
    Q->>K: Evaluation job
    K->>M: Answers + role context (smart tier)
    M-->>K: Sub-scores (validated)
    K->>K: Clamp + weighted overall computed by code
    K->>DB: Store evaluation (conditional claim, CHECK constraints on ranges)
    alt overall ≥ pass mark
        K->>DB: BEGIN · lock the role row (FOR UPDATE)<br/>free seat? → create team member · COMMIT
        Note over K,DB: First come, first served. When the last seat goes,<br/>the role closes; when every role is full the project starts
    else
        K->>DB: REJECTED + feedback + recommended courses
    end
    K-->>C: Email with result
```

## What makes it robust

| Risk                                     | Handling                                                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Double submit / duplicate job            | Deterministic job ids; workers claim rows with conditional updates                                      |
| Model returns out-of-range or extra data | Repair to schema limits, strict zod validation, DB CHECK constraints                                    |
| Model arithmetic                         | Overall scores are computed by code from fixed weights                                                  |
| Two candidates pass at the same moment   | Row lock on the role; exactly one takes the last seat (covered by E2E tests)                            |
| AI outage mid-interview                  | The interview plan carries the call; jobs retry transient errors, then fail visibly with a retry option |
| Prompt injection inside a CV or answer   | User content is escaped and fenced as data; scores are clamped and computed by code anyway              |
