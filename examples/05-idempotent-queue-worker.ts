/**
 * Example 5: slow AI work on a queue, with idempotent workers and classified retries.
 *
 * - The request records intent (a row in a pending status) and enqueues a job with a
 *   deterministic id, so double-submits collapse into one job.
 * - The worker "claims" its row with a conditional update, so a duplicate or late job is a no-op
 *   (see `evaluate` in example 03).
 * - Errors are classified: transient AI errors retry with exponential backoff; refusals and fatal
 *   errors become UnrecoverableError and stop at once.
 * - When a job finally gives up, the row is marked FAILED with a reason, so the user sees a retry
 *   option instead of an endless spinner.
 *
 * Sources: apps/api/src/queue/queue.module.ts, interviews/interview.processor.ts,
 *          interviews/interviews.service.ts (enqueue, markFailed).
 * Sanitized: the Redis connection and queue-prefix configuration are replaced with placeholders;
 * six other queues are omitted. Logic is unchanged.
 */

import { BullModule, InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Global, Logger, Module } from '@nestjs/common';
import { type Job, Queue, UnrecoverableError } from 'bullmq';
import { AiError } from '../ai/ai-provider'; // see example 03: kind + `retryable`
import { PrismaService } from '../common/prisma/prisma.service';

export const INTERVIEW_QUEUE = 'interview';
export const JOB_CV_SCREEN = 'cv.screen';
export const JOB_EVALUATE = 'interview.evaluate';

export interface InterviewJob {
  applicationId?: string;
  sessionId?: string;
}

// ── Queue defaults (one place for retry policy) ──────────────────────────────────────────────

@Global()
@Module({
  imports: [
    BullModule.forRoot({
      connection: {/* sanitized: Redis connection from validated configuration */},
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    }),
    BullModule.registerQueue({ name: INTERVIEW_QUEUE } /* , …6 more queues */),
  ],
  exports: [BullModule],
})
export class QueueModule {}

// ── Producer side ─────────────────────────────────────────────────────────────────────────────

export class InterviewsQueue {
  constructor(@InjectQueue(INTERVIEW_QUEUE) private readonly queue: Queue) {}

  async enqueue(name: string, data: InterviewJob, suffix: string) {
    // Deterministic job ids make double-submits collapse into one job.
    await this.queue.add(name, data, { jobId: `${name}-${suffix}` });
  }
}

// ── Worker side ───────────────────────────────────────────────────────────────────────────────

interface InterviewsService {
  screenCv(applicationId: string): Promise<void>;
  evaluate(sessionId: string): Promise<void>; // claims SUBMITTED → EVALUATED conditionally (example 03)
  markScreenFailed(applicationId: string, error: unknown): Promise<void>;
  markFailed(sessionId: string, error: unknown): Promise<void>;
}

/**
 * CV screening and interview evaluation, off the request path. Transient AI failures are
 * retried with backoff; when a job gives up, the screening or interview is marked FAILED so
 * the candidate sees a retry option instead of a spinner.
 */
@Processor(INTERVIEW_QUEUE, { concurrency: 2 })
export class InterviewProcessor extends WorkerHost {
  private readonly logger = new Logger(InterviewProcessor.name);

  constructor(private readonly interviews: InterviewsService) {
    super();
  }

  async process(job: Job<InterviewJob>): Promise<void> {
    try {
      if (job.name === JOB_CV_SCREEN) return await this.interviews.screenCv(job.data.applicationId!);
      if (job.name === JOB_EVALUATE) return await this.interviews.evaluate(job.data.sessionId!);
      throw new UnrecoverableError(`Unknown job ${job.name}`);
    } catch (e) {
      // A refusal or a fatal error won't get better on retry: stop now, don't burn attempts (or money).
      if (e instanceof AiError && !e.retryable) throw new UnrecoverableError(`${e.kind}: ${e.message}`);
      throw e; // transient: BullMQ retries with exponential backoff
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<InterviewJob> | undefined, error: Error) {
    if (!job) return;
    const exhausted =
      error instanceof UnrecoverableError ||
      error.name === 'UnrecoverableError' ||
      job.attemptsMade >= (job.opts.attempts ?? 1);
    if (!exhausted) {
      this.logger.warn(`Job ${job.id} attempt ${job.attemptsMade} failed, will retry: ${error.message}`);
      return;
    }
    if (job.name === JOB_CV_SCREEN && job.data.applicationId) {
      await this.interviews.markScreenFailed(job.data.applicationId, error);
    } else if (job.data.sessionId) {
      await this.interviews.markFailed(job.data.sessionId, error);
    }
  }
}

// ── Marking a failure is itself conditional ──────────────────────────────────────────────────

export async function markFailed(prisma: PrismaService, sessionId: string, reason: string) {
  // Only a SUBMITTED interview can become FAILED; if another attempt already evaluated it, nothing changes.
  await prisma.interviewSession.updateMany({
    where: { id: sessionId, status: 'SUBMITTED' },
    data: { status: 'FAILED', failedStage: 'EVALUATION', failureReason: reason.slice(0, 500) },
  });
  // The candidate's "Retry" moves FAILED → SUBMITTED (answers kept) and enqueues again with a new suffix.
}
