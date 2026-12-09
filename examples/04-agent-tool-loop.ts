/**
 * Example 4: a bounded, human-in-the-loop AI agent.
 *
 * The AI project manager is a tool-calling loop owned by our code:
 * - hard limits on steps, tool calls and proposals per run;
 * - typed tools with zod input schemas and a risk level (READ / WRITE_LOW / NEEDS_APPROVAL);
 * - invalid calls are recorded and fed back to the model as errors so it can correct itself;
 * - NEEDS_APPROVAL calls are stored as proposals and only run when a team member approves,
 *   *as that member*, through the same service (and permission checks) a human action uses;
 * - every step, call and result is persisted so the team can see exactly what the agent did.
 *
 * Sources: apps/api/src/pm/tool-registry.ts, pm/agent.service.ts, pm/pm-ai.ts (limits).
 * Sanitized: the system prompt, project-snapshot and memory prompt blocks are removed; 9 of the 10
 * tools are omitted (one approval-gated tool is kept as the example, without its role, assignee and
 * sprint options); realtime notifications,
 * token accounting and the approval endpoint are shortened. The control flow is unchanged.
 */

import { Prisma, type ToolRisk } from '@prisma/client';
import { z } from 'zod/v4';
import type { AiContentBlock, AiMessage, AiProvider, AiToolDefinition } from '../ai/ai-provider';
import type { AuthUser } from '../common/auth/auth-user';
import { DomainError } from '../common/errors/domain-error';
import { PrismaService } from '../common/prisma/prisma.service';
import { TasksService } from '../tasks/tasks.service';

export const MAX_AGENT_STEPS = 8;
export const MAX_TOOL_CALLS = 20;
export const MAX_PROPOSALS = 5;

// ── Tool registry ─────────────────────────────────────────────────────────────────────────────

export interface ToolContext {
  projectId: string;
  slug: string;
  runId: string;
  /** Set when executing an approved proposal: the member who approved it. */
  approver?: AuthUser;
}

export class ToolInputError extends Error {}

interface ToolDef<S extends z.ZodType> {
  name: string;
  description: string;
  risk: ToolRisk; // 'READ' | 'WRITE_LOW' | 'NEEDS_APPROVAL'
  schema: S;
  label: (input: z.infer<S>) => string; // human-readable line shown on the approval card
  run: (ctx: ToolContext, input: z.infer<S>) => Promise<unknown>;
}

const FIBONACCI_POINTS = [1, 2, 3, 5, 8, 13] as const;

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDef<z.ZodType>>();

  constructor(private readonly tasks: TasksService) {
    // (get_board, get_task, get_activity, get_team, get_memory, remember, post_message,
    //  comment_on_task and update_task are registered the same way; omitted here.)
    this.register({
      name: 'create_task',
      description: 'Propose a new task. A team member must approve it before it is created.',
      risk: 'NEEDS_APPROVAL',
      schema: z.object({
        title: z.string().min(3).max(200),
        description: z.string().max(2000).optional(),
        priority: z.enum(['LOW', 'MEDIUM', 'HIGH']),
        estimate: z
          .number()
          .int()
          .refine((n) => (FIBONACCI_POINTS as readonly number[]).includes(n), {
            message: `Estimate must be one of ${FIBONACCI_POINTS.join(', ')}`,
          }),
        add_to_active_sprint: z.boolean(),
      }),
      label: (i) => `Create task “${i.title}” (${i.priority.toLowerCase()}, ${i.estimate} pts)`,
      run: async (ctx, i) => {
        // Runs through the normal service *as the approving member*: same rules, same permissions,
        // same audit trail as if they had clicked "New task" themselves.
        const approver = this.requireApprover(ctx);
        const created = await this.tasks.create(approver, ctx.slug, {
          title: i.title,
          description: i.description,
          priority: i.priority,
          estimate: i.estimate,
          status: 'BACKLOG',
        });
        return { created: created.key };
      },
    });
  }

  private register<S extends z.ZodType>(def: ToolDef<S>) {
    this.tools.set(def.name, def as unknown as ToolDef<z.ZodType>);
  }

  /** JSON-schema tool definitions sent to the model. */
  definitions(): AiToolDefinition[] {
    return [...this.tools.values()].map((t) => ({
      name: t.name,
      description: `${t.description}${t.risk === 'NEEDS_APPROVAL' ? ' (Needs human approval.)' : ''}`,
      inputSchema: z.toJSONSchema(t.schema, { io: 'input' }) as Record<string, unknown>,
    }));
  }

  get(name: string) {
    return this.tools.get(name) ?? null;
  }

  /** Validates model-proposed input. Returns the parsed input or a readable error for the model. */
  parse(name: string, input: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
    const tool = this.get(name);
    if (!tool) return { ok: false, error: `Unknown tool "${name}".` };
    const r = tool.schema.safeParse(input);
    if (!r.success) {
      return { ok: false, error: r.error.issues.map((x) => `${x.path.join('.') || 'input'}: ${x.message}`).join('; ') };
    }
    return { ok: true, value: r.data };
  }

  async execute(ctx: ToolContext, name: string, input: unknown): Promise<unknown> {
    const tool = this.get(name);
    if (!tool) throw new ToolInputError(`Unknown tool "${name}".`);
    return tool.run(ctx, tool.schema.parse(input));
  }

  private requireApprover(ctx: ToolContext): AuthUser {
    if (!ctx.approver) throw new ToolInputError('This action needs a team member’s approval.');
    return ctx.approver;
  }
}

// ── The run loop (executed by a BullMQ worker) ─────────────────────────────────────────────────

export class AgentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiProvider,
    private readonly tools: ToolRegistry,
  ) {}

  async execute(runId: string): Promise<void> {
    // Idempotent claim: a duplicate or late job does nothing.
    const claimed = await this.prisma.agentRun.updateMany({
      where: { id: runId, status: 'QUEUED' },
      data: { status: 'RUNNING', startedAt: new Date() },
    });
    if (claimed.count !== 1) return;
    const run = await this.prisma.agentRun.findUniqueOrThrow({
      where: { id: runId },
      include: { project: { select: { slug: true } } },
    });

    try {
      const system = '…'; // sanitized: system prompt + project snapshot + project-scoped memory
      const messages: AiMessage[] = [{ role: 'user', content: `Your task for this run: ${run.goal}` }];
      const definitions = this.tools.definitions();
      let calls = 0;
      let proposals = 0;
      let finalText: string | null = null;

      for (let index = 0; index < MAX_AGENT_STEPS; index++) {
        const res = await this.ai.toolCall({
          purpose: 'pm.agent',
          system,
          messages,
          tools: definitions,
          maxTokens: 4000,
        });
        const step = await this.prisma.agentStep.create({ data: { runId, index, text: res.text.trim() || null } });
        if (!res.toolCalls.length) {
          finalText = res.text.trim() || null; // the model is done
          break;
        }

        const assistant: AiContentBlock[] = [];
        if (res.text.trim()) assistant.push({ type: 'text', text: res.text });
        const results: AiContentBlock[] = [];
        for (const call of res.toolCalls) {
          assistant.push({ type: 'tool_use', id: call.id, name: call.name, input: call.input });
          const out = await this.handleCall(run.projectId, run.project.slug, runId, step.id, call, {
            overCallLimit: ++calls > MAX_TOOL_CALLS,
            overProposalLimit: proposals >= MAX_PROPOSALS,
          });
          if (out.proposed) proposals++;
          results.push({ type: 'tool_result', tool_use_id: call.id, content: out.text, is_error: out.error });
        }
        messages.push({ role: 'assistant', content: assistant }, { role: 'user', content: results });
        if (index === MAX_AGENT_STEPS - 1) finalText = `Stopped after ${MAX_AGENT_STEPS} steps (the per-run limit).`;
      }

      await this.prisma.agentRun.update({
        where: { id: runId },
        data: { status: 'COMPLETED', finishedAt: new Date(), summary: finalText?.slice(0, 4000) ?? null },
      });
    } catch {
      // Users see a plain message; details go to the server log.
      await this.prisma.agentRun.update({
        where: { id: runId },
        data: { status: 'FAILED', finishedAt: new Date(), error: 'The AI was unavailable. Try again shortly.' },
      });
    }
  }

  private async handleCall(
    projectId: string,
    slug: string,
    runId: string,
    stepId: string,
    call: { id: string; name: string; input: unknown },
    limits: { overCallLimit: boolean; overProposalLimit: boolean },
  ): Promise<{ text: string; error: boolean; proposed: boolean }> {
    const tool = this.tools.get(call.name);
    const parsed = this.tools.parse(call.name, call.input);
    const base = {
      runId,
      stepId,
      toolUseId: call.id,
      tool: call.name.slice(0, 60),
      input: (call.input ?? {}) as Prisma.InputJsonValue,
      risk: tool?.risk ?? 'READ',
    };
    // Failures are recorded (visible to the team) and returned to the model as tool errors.
    const fail = async (error: string) => {
      await this.prisma.agentToolCall.create({
        data: { ...base, status: 'FAILED', result: { create: { ok: false, output: { error } } } },
      });
      return { text: `Error: ${error}`, error: true, proposed: false };
    };

    if (limits.overCallLimit) return fail(`Tool call limit (${MAX_TOOL_CALLS}) reached for this run. Finish up.`);
    if (!tool || !parsed.ok) return fail(parsed.ok ? `Unknown tool "${call.name}".` : parsed.error);

    if (tool.risk === 'NEEDS_APPROVAL') {
      if (limits.overProposalLimit) return fail(`Proposal limit (${MAX_PROPOSALS}) reached for this run.`);
      const c = await this.prisma.agentToolCall.create({
        data: { ...base, input: parsed.value as Prisma.InputJsonValue, status: 'PROPOSED' },
      });
      // Tell the model plainly that nothing happened yet, so it doesn't report it as done.
      return {
        text: JSON.stringify({
          status: 'proposed',
          proposal_id: c.id,
          note: 'Waiting for a team member to approve. It has NOT happened yet.',
        }),
        error: false,
        proposed: true,
      };
    }

    try {
      // READ and WRITE_LOW run immediately, scoped to this run's project.
      const output = await this.tools.execute({ projectId, slug, runId }, call.name, parsed.value);
      await this.prisma.agentToolCall.create({
        data: {
          ...base,
          input: parsed.value as Prisma.InputJsonValue,
          status: 'EXECUTED',
          result: { create: { ok: true, output: (output ?? null) as Prisma.InputJsonValue } },
        },
      });
      const s = JSON.stringify(output);
      return { text: s.length > 12_000 ? `${s.slice(0, 12_000)}… (truncated)` : s, error: false, proposed: false };
    } catch (e) {
      if (e instanceof ToolInputError || e instanceof DomainError) return fail(e.message);
      throw e;
    }
  }

  // Approval (shortened): a conditional claim PROPOSED → APPROVED by the member, then
  //   tools.execute({ projectId, slug, runId, approver: member }, call.tool, call.input)
  // A failed execution is recorded as FAILED with the reason; a rejection is recorded too.
}
