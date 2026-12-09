# Screenshots

Screenshots are **not committed yet**. This file is the shot list: which screens to capture, why each matters to a reviewer, and what to hide before publishing.

## How to capture

- Use the **live site** with a test account, or a local stack with the demo seed. **Never capture real users' data.**
- Browser window **1440 × 900**, 100 % zoom, light theme (add one dark-theme shot at the end if you like).
- Save as PNG with a numbered, descriptive name, e.g. `01-landing.png`, and keep each file under ~500 KB.
- Before you commit, look at every image at full size for emails, names, avatars, tokens, URLs and notification toasts.

## Shot list (12)

| #   | File name                  | Screen                                                                                              | Why it matters                                                                                          | Hide / blur                                                                     |
| --- | -------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 01  | `01-landing.png`           | Landing page                                                                                        | The product in one look: learn → build in teams → get hired                                             | Nothing                                                                         |
| 02  | `02-study-ai-buddy.png`    | Study workspace: video, notes and the AI tutor answering                                            | AI grounded in the transcript around the current video time                                             | Account avatar and name in the header                                           |
| 03  | `03-voice-interview.png`   | Live voice interview mid-conversation (question + live transcript)                                  | Real-time voice UX over a schema-validated, code-normalised interview flow                              | Candidate name; anything personal said in the answer                            |
| 04  | `04-cv-screening.png`      | Application result: CV score breakdown + feedback + recommended courses                             | Code-computed weighted scores and actionable feedback instead of a black-box verdict                    | Candidate name, CV file name                                                    |
| 05  | `05-project-discovery.png` | Project discovery: tracks, difficulty, team versions, open seats                                    | Breadth of the catalogue and the team-version model                                                     | Nothing                                                                         |
| 06  | `06-workspace-board.png`   | Workspace board with sprint, tasks, dependencies, PR/CI badges                                      | The core collaboration surface and its state machine                                                    | Team members' names and avatars                                                 |
| 07  | `07-ai-pm-approvals.png`   | AI project manager tab: a run's steps and tool calls, plus a pending proposal with Approve / Reject | Human-in-the-loop agent design, with the full audit trail visible                                       | Member names; any chat text quoted in the run                                   |
| 08  | `08-meeting-summary.png`   | Asynchronous stand-up: personal questions and the AI summary (highlights, risks)                    | AI meetings that feed project memory                                                                    | Member names and their answers                                                  |
| 09  | `09-github-ai-review.png`  | GitHub tab with an AI code review on a pull request (verdict + findings)                            | LangGraph review pipeline with verified, line-anchored findings                                         | **Repository and organisation names**, GitHub usernames, branch names           |
| 10  | `10-manager-test.png`      | Manager test result: load-test numbers (requests, errors, p95) and the AI review's gaps / fix tasks | Automated acceptance: deterministic load-test verdict + AI review                                       | **The tested deployment URL**, member names                                     |
| 11  | `11-debug-exercise.png`    | Debugging exercise: multi-file editor, failing tests, AI coach hint                                 | In-browser code execution (Web Worker, Python via WebAssembly) and a coach that never sees the solution | Nothing                                                                         |
| 12  | `12-profile-jobs.png`      | Profile activity graph and demonstrated skills, or Jobs with match scores                           | Learning → skills → job matching loop                                                                   | Name, username, avatar, profile URL; company names are public listings and fine |

Optional extras: the product tour overlay, the admin team-selection proposal screen (blur every candidate), a mobile-width screenshot, and a dark-theme version of the board.

## Must never appear in a screenshot

- Email addresses (including in the account menu, settings or notification toasts)
- Real people's names, usernames, avatars or profile links (use test accounts, or blur)
- Admin-only screens showing other users' data
- Browser developer tools with network requests, cookies, tokens or headers
- Address bar contents other than the public domain
- GitHub organisation or repository names, deployment URLs and verification tokens
- Cloud consoles, terminals, environment files or logs

## Adding them to the README

Once the files exist, add a gallery to the main README, for example:

```markdown
| Study with the AI tutor                               | Voice interview                                        |
| ----------------------------------------------------- | ------------------------------------------------------ |
| ![Study workspace](screenshots/02-study-ai-buddy.png) | ![Voice interview](screenshots/03-voice-interview.png) |
```
