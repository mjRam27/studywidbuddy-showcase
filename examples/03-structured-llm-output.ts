/**
 * Example 3: treating LLM output as untrusted input.
 *
 * Pipeline for every state-changing AI call:
 *   zod schema → provider-side structured output (shape enforced)
 *   → repair to the schema's limits (length / count / range are only *hints* to the model)
 *   → strict zod validation → code computes the consequential numbers → conditional DB write.
 *
 * Sources: apps/api/src/ai/coerce.ts, ai/anthropic.provider.ts (generateStructured, error mapping),
 *          interviews/interview-ai.ts (schema), interviews/scoring.ts, interviews/interviews.service.ts (evaluate).
 * Sanitized: prompt text and prompt builders are removed entirely; model names and configuration are
 * omitted; seat assignment, notifications and course recommendations after the evaluation are cut.
 * The validation and scoring logic is unchanged.
 */

import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';

// ── The output contract ─────────────────────────────────────────────────────────────────────

const score = z.number().int().min(0).max(100);

export const EvaluationSchema = z.object({
  technicalScore: score,
  problemSolvingScore: score,
  communicationScore: score,
  projectFitScore: score,
  strengths: z.array(z.string().min(3).max(300)).min(1).max(4),
  areasToImprove: z.array(z.string().min(3).max(300)).min(1).max(4),
  /** Required skills (exact names) the interview showed weak or no evidence for. */
  skillGaps: z.array(z.string().max(80)).max(8),
  /** A role key from the project, or null when no role fits better than the one applied for. */
  recommendedRoleKey: z.string().max(60).nullable(),
  summary: z.string().min(20).max(1200),
  // Note: no "overallScore". The model is never asked for the number that decides the outcome.
});

// ── Typed errors decide retry behaviour in the queue worker (see example 05) ────────────────

export type AiErrorKind = 'UNAVAILABLE' | 'INVALID_OUTPUT' | 'REFUSED' | 'FATAL' | 'DISABLED';
export class AiError extends Error {
  constructor(
    readonly kind: AiErrorKind,
    message: string,
  ) {
    super(message);
  }
  /** Busy provider or a bad sample: a retry usually helps. Refusals and fatal errors don't. */
  get retryable() {
    return this.kind === 'UNAVAILABLE' || this.kind === 'INVALID_OUTPUT';
  }
}

// ── Repair step: bring JSON within the schema's limits before strict validation ────────────

interface JsonSchema {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  anyOf?: JsonSchema[];
  maxLength?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
}

const typeOf = (v: unknown): string =>
  v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'number' ? 'number' : typeof v;

/** Cuts at a word boundary near the limit and adds an ellipsis, staying within the limit. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, Math.max(0, max - 1));
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * Truncate long strings, drop extra list items, clamp and round numbers. Anything that can't be
 * repaired this way (missing fields, too few items, wrong enum values) still fails validation.
 * (anyOf/oneOf handling shortened here.)
 */
export function coerceToSchema(value: unknown, schema: JsonSchema): unknown {
  if (value === null || value === undefined) return value;
  const types = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  const t = typeOf(value);

  if (t === 'string' && types.includes('string')) {
    return schema.maxLength !== undefined ? truncate(value as string, schema.maxLength) : value;
  }
  if (t === 'number' && (types.includes('number') || types.includes('integer'))) {
    let n = value as number;
    if (!Number.isFinite(n)) return n;
    if (types.includes('integer') && !types.includes('number')) n = Math.round(n);
    if (schema.minimum !== undefined) n = Math.max(schema.minimum, n);
    if (schema.maximum !== undefined) n = Math.min(schema.maximum, n);
    return n;
  }
  if (t === 'array' && types.includes('array')) {
    let arr = value as unknown[];
    if (schema.maxItems !== undefined) arr = arr.slice(0, schema.maxItems);
    return schema.items ? arr.map((x) => coerceToSchema(x, schema.items!)) : arr;
  }
  if (t === 'object' && types.includes('object') && schema.properties) {
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = { ...obj };
    for (const [k, sub] of Object.entries(schema.properties)) if (k in obj) out[k] = coerceToSchema(obj[k], sub);
    return out;
  }
  return value;
}

// ── Provider adapter: structured output + repair + strict validation ───────────────────────

export async function generateStructured<T>(
  client: Anthropic,
  req: { model: string; system: string; user: string; schema: z.ZodType<T>; maxTokens: number },
): Promise<T> {
  try {
    const format = betaZodOutputFormat(req.schema);
    // create(), not parse(): we validate ourselves *after* the repair step.
    const res = await client.beta.messages.create({
      model: req.model,
      max_tokens: req.maxTokens,
      system: req.system,
      messages: [{ role: 'user', content: req.user }],
      output_config: { format: { type: format.type, schema: format.schema } },
    });
    if (res.stop_reason === 'refusal') throw new AiError('REFUSED', 'The model declined this request.');
    if (res.stop_reason === 'max_tokens') throw new AiError('INVALID_OUTPUT', 'The model ran out of output tokens.');

    let raw: unknown;
    try {
      raw = JSON.parse(res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join(''));
    } catch {
      throw new AiError('INVALID_OUTPUT', 'Model output was not valid JSON.');
    }
    const checked = req.schema.safeParse(coerceToSchema(raw, z.toJSONSchema(req.schema) as JsonSchema));
    if (!checked.success) {
      const issue = checked.error.issues[0];
      throw new AiError('INVALID_OUTPUT', `Model output failed validation at ${issue?.path.join('.') || 'root'}`);
    }
    return checked.data;
  } catch (e) {
    if (e instanceof AiError) throw e;
    if (
      e instanceof Anthropic.RateLimitError ||
      e instanceof Anthropic.InternalServerError ||
      e instanceof Anthropic.APIConnectionError
    ) {
      throw new AiError('UNAVAILABLE', 'The AI provider is busy or unreachable.');
    }
    throw new AiError('FATAL', e instanceof Error ? e.message : 'Unknown AI error');
  }
  // (Real code: every call, successful or not, is logged with model, tokens, duration and outcome.
  //  Prompts and outputs are not logged.)
}

// ── Code decides: weighted overall score from clamped sub-scores ───────────────────────────

/** Fixed weights, so scores are consistent across evaluations and auditable. */
export const SCORE_WEIGHTS = {
  technicalScore: 0.4,
  problemSolvingScore: 0.25,
  communicationScore: 0.15,
  projectFitScore: 0.2,
} as const;
type SubScores = Record<keyof typeof SCORE_WEIGHTS, number>;

export function clampScore(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, Math.round(n)));
}

export function overallScore(s: SubScores): number {
  const keys = Object.keys(SCORE_WEIGHTS) as (keyof SubScores)[];
  return Math.round(keys.reduce((sum, k) => sum + clampScore(s[k]) * SCORE_WEIGHTS[k], 0));
}

// ── Using it (shape of interviews.service.ts → evaluate, simplified) ─────────────────────────
//
//   const v = await ai.generateStructured({ purpose: 'interview.evaluation', schema: EvaluationSchema, ... });
//   const sub = { technicalScore: clampScore(v.technicalScore), ... };
//   const overall = overallScore(sub);                                   // never the model's number
//   const roleId = v.recommendedRoleKey ? roleIdsByKey.get(v.recommendedRoleKey) ?? null : null; // allow-list
//
//   await prisma.$transaction(async (tx) => {
//     // Conditional claim: a duplicate or late job can't store a second evaluation.
//     const claimed = await tx.interviewSession.updateMany({
//       where: { id: sessionId, status: 'SUBMITTED' },
//       data: { status: 'EVALUATED', evaluatedAt: new Date() },
//     });
//     if (claimed.count !== 1) return;
//     await tx.candidateEvaluation.create({
//       data: { sessionId, ...sub, overallScore: overall, recommendedRoleId: roleId,
//               skillGaps: onlyRealRequiredSkills(v.skillGaps), /* … */ },
//     });
//   });
//
// Database CHECK constraints keep every score in 0..100 regardless of where it came from.
