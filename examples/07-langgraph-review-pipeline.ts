/**
 * Example 7: a multi-step AI pipeline as a LangGraph state graph (AI pull-request review).
 *
 *   START → triage ──(no reviewable files)──────────────────────────────→ END
 *              └─ Send × N → reviewChunk (parallel, smart tier) → verify → summarize (fast tier) → END
 *
 * - LangGraph does orchestration: fan-out with `Send`, joining parallel branches through reducers,
 *   conditional routing.
 * - Every model call still goes through our AiProvider (structured output + validation, usage
 *   logging, tiers, error types); see example 03.
 * - Deterministic steps are plain code: triage (skip lockfiles/generated/binary, chunk by size),
 *   verify (drop findings on lines that aren't in the diff, de-duplicate, sort, cap) and the verdict.
 * - The summary is optional: if the model fails, a template keeps the findings.
 * - Fetching from and posting to GitHub stay in the calling service, which stores the review first
 *   and keys it per commit, so retries never post twice or pay twice.
 *
 * Sources: apps/api/src/github/review/review-graph.ts, github/review/diff.ts.
 * Sanitized: prompt builders and the review/summary schemas' prompt wording are removed; the diff
 * triage and chunking helpers are referenced, not copied. Graph structure and verification logic unchanged.
 */

import { Annotation, END, Send, START, StateGraph } from '@langchain/langgraph';
import { z } from 'zod';
import { AiError, type AiProvider } from '../../ai/ai-provider';
import type { GithubPrFile } from '../github-client';
import { chunkFiles, type DiffFile, type SkippedFile, triageFiles } from './diff'; // deterministic helpers (omitted)

// ── Types and schemas (shape only) ───────────────────────────────────────────────────────────

export const REVIEW_SEVERITIES = ['BLOCKER', 'MAJOR', 'MINOR', 'NIT'] as const;
export interface ReviewFinding {
  path: string;
  line: number;
  severity: (typeof REVIEW_SEVERITIES)[number];
  title: string;
  body: string;
}
type ReviewContext = { title: string; description: string; taskKey: string | null }; // simplified

const FindingSchema = z.object({
  path: z.string().min(1).max(400),
  line: z.number().int().min(1),
  severity: z.enum(REVIEW_SEVERITIES),
  // (the real schema also has a category enum and an optional code suggestion)
  title: z.string().min(3).max(120),
  body: z.string().min(10).max(1200),
});
const ChunkReviewSchema = z.object({
  findings: z.array(FindingSchema).max(15),
  /** What these files change, in one or two sentences, for the summary step. */
  notes: z.string().max(600),
});
const ReviewSummarySchema = z.object({ summary: z.string().min(20).max(1500) });

const SANITIZED_PROMPT = { system: '…', user: '…' }; // real prompts are not published

// ── Deterministic verification: model output is untrusted ────────────────────────────────────

export const REVIEW_LIMITS = { maxFindings: 20 } as const;
const rank = (s: ReviewFinding['severity']) => REVIEW_SEVERITIES.indexOf(s);

/**
 * Keep only findings on a reviewed file and a line GitHub can comment on, drop duplicates,
 * most severe first, capped.
 */
export function verifyFindings(findings: ReviewFinding[], files: DiffFile[]): ReviewFinding[] {
  const lines = new Map(files.map((f) => [f.path, new Set(f.commentable)]));
  const seen = new Set<string>();
  return findings
    .filter((f) => lines.get(f.path)?.has(f.line))
    .filter((f) => {
      const key = `${f.path}:${f.line}:${f.title.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => rank(a.severity) - rank(b.severity) || a.path.localeCompare(b.path) || a.line - b.line)
    .slice(0, REVIEW_LIMITS.maxFindings);
}

/** The verdict is decided by code, not by the model: blockers or major issues mean changes are suggested. */
export function verdictFor(findings: ReviewFinding[]): 'LOOKS_GOOD' | 'CHANGES_SUGGESTED' {
  return findings.some((f) => f.severity === 'BLOCKER' || f.severity === 'MAJOR') ? 'CHANGES_SUGGESTED' : 'LOOKS_GOOD';
}

// ── Graph state: reducers join the parallel branches ─────────────────────────────────────────

const concat = <T>(a: T[], b: T[]) => a.concat(b);

export const ReviewState = Annotation.Root({
  context: Annotation<ReviewContext>,
  files: Annotation<GithubPrFile[]>,
  userId: Annotation<string | undefined>,
  review: Annotation<DiffFile[]>,
  chunks: Annotation<DiffFile[][]>,
  skipped: Annotation<SkippedFile[]>({ reducer: concat, default: () => [] }),
  /** Raw findings from every chunk (joined by the reducer), before line checks. */
  raw: Annotation<ReviewFinding[]>({ reducer: concat, default: () => [] }),
  notes: Annotation<string[]>({ reducer: concat, default: () => [] }),
  models: Annotation<string[]>({ reducer: concat, default: () => [] }),
  findings: Annotation<ReviewFinding[]>,
  verdict: Annotation<'LOOKS_GOOD' | 'CHANGES_SUGGESTED'>,
  summary: Annotation<string>,
});
type S = typeof ReviewState.State;

interface ChunkInput {
  context: ReviewContext;
  userId: string | undefined;
  chunk: DiffFile[];
  index: number;
  total: number;
}

// ── The graph ─────────────────────────────────────────────────────────────────────────────────

export function buildReviewGraph(ai: AiProvider) {
  return new StateGraph(ReviewState)
    .addNode('triage', (s: S) => {
      const t = triageFiles(s.files); // skip lockfiles, generated, minified, binary; number diff lines
      const c = chunkFiles(t.review); // prompt-sized chunks; overflow is reported as skipped
      return { review: t.review, chunks: c.chunks, skipped: [...t.skipped, ...c.overflow] };
    })
    .addNode('reviewChunk', async (input: ChunkInput) => {
      const r = await ai.generateStructured({
        purpose: 'review.chunk',
        userId: input.userId,
        system: SANITIZED_PROMPT.system,
        messages: [{ role: 'user', content: SANITIZED_PROMPT.user }],
        schema: ChunkReviewSchema,
        effort: 'medium',
        maxTokens: 8000,
      });
      return { raw: r.value.findings, notes: [r.value.notes.trim()].filter(Boolean), models: [r.model] };
    })
    .addNode('verify', (s: S) => {
      const findings = verifyFindings(s.raw, s.review);
      return { findings, verdict: verdictFor(findings) };
    })
    .addNode('summarize', async (s: S) => {
      const facts = { notes: s.notes, findings: s.findings, verdict: s.verdict, filesReviewed: s.review.length };
      try {
        const r = await ai.generateStructured({
          purpose: 'review.summary',
          userId: s.userId,
          system: SANITIZED_PROMPT.system,
          messages: [{ role: 'user', content: SANITIZED_PROMPT.user }],
          schema: ReviewSummarySchema,
          tier: 'fast',
          maxTokens: 1500,
        });
        return { summary: r.value.summary.trim(), models: [r.model] };
      } catch (e) {
        // The findings are the valuable part; a missing summary shouldn't lose them.
        if (!(e instanceof AiError)) throw e;
        return { summary: fallbackSummary(facts) };
      }
    })
    .addEdge(START, 'triage')
    .addConditionalEdges(
      'triage',
      // Fan out: one parallel reviewChunk branch per chunk, or straight to END if nothing to review.
      (s: S) =>
        s.chunks.length
          ? s.chunks.map(
              (chunk, index) =>
                new Send('reviewChunk', {
                  context: s.context,
                  userId: s.userId,
                  chunk,
                  index,
                  total: s.chunks.length,
                } satisfies ChunkInput),
            )
          : END,
      ['reviewChunk', END],
    )
    .addEdge('reviewChunk', 'verify')
    .addEdge('verify', 'summarize')
    .addEdge('summarize', END)
    .compile();
}

export function fallbackSummary(f: { findings: ReviewFinding[]; verdict: string; filesReviewed: number }): string {
  if (!f.findings.length) return `Reviewed ${f.filesReviewed} file(s) and found nothing that needs changing.`;
  const top = f.findings[0];
  return `Reviewed ${f.filesReviewed} file(s) with ${f.findings.length} finding(s). Start with ${top.path}:${top.line}: ${top.title}.`;
}

// Usage (in the review service):
//   const out = await buildReviewGraph(ai).invoke({ context, files, userId });
//   → store { verdict, findings, summary } for this commit, then post one advisory COMMENT review
//     with inline comments (falling back to findings in the body if GitHub rejects a line).
