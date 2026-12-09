# AI systems

Prompts are intentionally not published. This page describes how the AI parts are built and constrained.

## Providers and model routing

| Provider / tier            | Used for                                                                                                                                                                                                              |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude, **smart** tier     | Anything that judges a person or changes state: CV screening, interview planning and evaluation, quiz grading, project plans, agent runs, meeting summaries and in-depth questions, PR code review, acceptance review |
| Claude, **fast** tier      | Conversational, high-volume work: AI tutor chat and voice answers, quiz and check-in questions, live interview turns, review summaries                                                                                |
| Gemini, primary + fallback | Video transcription (it accepts a public video URL) and the debugging coach (explains, never changes state). If the primary model is overloaded or times out, a fallback model answers.                               |

All Claude calls go through one internal `AiProvider` interface; requests carry a `purpose` (for logs), a `tier` and an effort level. Domain code never imports a vendor SDK.

## Where AI is used

| Feature                     | AI's job                                                                                  | Execution                           |
| --------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------- |
| CV screening                | Read the PDF directly, produce sub-scores and feedback                                    | Queue                               |
| Voice interview             | Plan topics; choose the next move each turn; evaluate answers                             | Request (turns), queue (evaluation) |
| AI tutor                    | Answer grounded in course outline, notes and the transcript around the current video time | Request                             |
| Spoken quiz                 | Write questions about finished lessons; grade answers                                     | Queue                               |
| Video transcripts           | Produce timed transcript segments                                                         | Queue                               |
| Debugging coach             | Explain code and failures (hint mode never receives the solution)                         | Request                             |
| Project planning            | Draft milestones, sprints, tasks and dependencies                                         | Queue                               |
| AI project manager agent    | Observe the project, keep memory, post updates, propose task changes                      | Queue                               |
| Meetings                    | Write personal stand-up questions; summarise answers into highlights, risks, memory       | Queue                               |
| PR code review              | Review diff chunks in parallel; summarise                                                 | Queue (LangGraph)                   |
| Acceptance ("manager test") | Review deliverables against the evidence; write a closing talk                            | Queue                               |

## Context assembly (no RAG)

No vector retrieval is used. Context is assembled **deterministically** from the database for each call, for example:

- the tutor gets the course outline with progress, lesson summaries, the learner's note and the transcript from a few minutes before to shortly after the current video position;
- the agent gets a compact project snapshot (board, team, sprint, recent activity) plus its project-scoped memory;
- the acceptance review gets the brief, deliverables, every task with acceptance criteria, pull requests with CI status and code-review verdicts, and the load-test result.

This keeps context predictable, testable and scoped to what the user may see.

## Structured outputs and validation

1. A zod schema defines the expected output; the provider is asked for JSON in that shape.
2. Shape is enforced by the provider, but length and numeric limits are only hints, so the output is **repaired to the schema's limits** (truncate, trim, clamp).
3. **Strict validation** follows. Invalid output is a retryable error; refusals and fatal errors are not retried.
4. **Code computes what matters** (scores, verdicts, thresholds) and **allow-lists references** (role keys, lesson ids, diff lines).
5. Database **CHECK constraints** enforce ranges regardless of the source.

Example: [../examples/03-structured-llm-output.ts](../examples/03-structured-llm-output.ts).

## Agent architecture

The AI project manager is a **bounded tool-calling loop** owned by our code:

- fixed limits on steps per run, tool calls per run, proposals per run and manual runs per day;
- **10 tools** over existing domain services: 5 read tools, 3 low-risk writes (its own memory, chat posts, task comments) and 2 approval-gated tools (create task, change task);
- every tool input is validated with zod and every reference is resolved **inside the run's project only**;
- approval-gated calls are stored as proposals; when a team member approves, the action runs **with that member's identity and permissions**;
- every run, step, call and result is persisted and shown to the team;
- invalid calls are recorded as failures and fed back to the model so it can correct itself.

**Memory:** facts, decisions and risks the agent keeps across runs, stored per project, visible to the team and correctable (entries can be archived). No query reads memory across projects, and a test checks that.

**Meetings:** asynchronous stand-ups. Each member gets personal questions (answered by voice or text); teammates' answers stay hidden until the summary; the summary feeds memory, chat and possibly a follow-up agent run.

Example: [../examples/04-agent-tool-loop.ts](../examples/04-agent-tool-loop.ts).

## Multi-step pipeline: PR code review (LangGraph)

```
triage (code) → fan out: review chunk × N in parallel (smart) → verify (code) → summarise (fast)
```

Triage skips lockfiles, generated, minified and binary files and splits the diff into prompt-sized chunks. Verify drops findings on lines that aren't in the diff, de-duplicates, sorts by severity and caps the count; the **verdict is computed from severities by code**. The summary falls back to a plain template if the model fails. Reviews are posted as advisory comments that never block a merge, stored before posting and keyed per commit, so retries never pay twice or post twice.

Example: [../examples/07-langgraph-review-pipeline.ts](../examples/07-langgraph-review-pipeline.ts).

## Human-in-the-loop points

- Agent task changes require approval.
- Team formation for interview-based projects is proposed by an algorithm and approved by an admin.
- Code reviews are advisory.
- Plans requested by a team are proposals; the only automatically applied plan is the first board when a team forms, which is structurally validated first.

## Prompt-injection safeguards

- Everything a user wrote (CVs, answers, notes, task text, PR titles, descriptions and diffs) is placed inside tagged blocks with angle brackets escaped, so it can't close its block, and the system prompt marks it as data.
- The blast radius is limited by design: outputs are validated, scores are computed by code, references are allow-listed, and consequential actions require approval.
- In hint mode, the debugging coach **never receives the solution**, so it can't be talked into revealing it.

## Fallbacks and failure handling

| Situation                        | Behaviour                                                                     |
| -------------------------------- | ----------------------------------------------------------------------------- |
| AI not configured                | Features return "not configured"; nothing is faked                            |
| Provider busy / transient errors | Queue retries with exponential backoff; Gemini switches to the fallback model |
| Model fails mid-interview        | The interview's pre-generated plan continues the call                         |
| Summary or closing talk fails    | A template is used; findings and results are kept                             |
| Job gives up                     | The record shows a plain message and a retry option                           |

## Cost and latency tracking

Every call records purpose, provider, model, input/output tokens, duration, success and error kind, linked to the user it was made for. Prompts and outputs are **not stored**. Rate limits apply to AI endpoints, and applying to projects (which triggers paid AI work) requires a verified email.

## Probabilistic vs deterministic summary

See the table at the end of [../diagrams/ai-flow.md](../diagrams/ai-flow.md).
