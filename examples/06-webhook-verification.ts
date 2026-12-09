/**
 * Example 6: receiving GitHub webhooks safely.
 *
 * - Authenticated by an HMAC-SHA256 signature over the *raw* request body (not the re-serialised
 *   JSON), compared in constant time. No user token is involved, so the route is public.
 * - At-least-once delivery: every delivery id is inserted first; a duplicate hits the primary key
 *   (Prisma error P2002) and is acknowledged without being processed again.
 * - Events for repositories that aren't team repositories are ignored.
 * - Processing errors are stored on the delivery row and re-thrown, so GitHub shows a failed
 *   delivery and it can be redelivered.
 * - After processing, a realtime event tells the team's open browsers to refetch (REST stays the
 *   source of truth; sockets carry no authoritative state).
 *
 * Sources: apps/api/src/github/webhook.service.ts, github/github.controller.ts.
 * Sanitized: the secret comes from a constructor value instead of the validated env object;
 * the event handlers (PR ↔ task linking, CI status, AI review trigger) are omitted. Logic unchanged.
 */

import { Controller, Headers, HttpCode, Post, RawBodyRequest, Req, UnauthorizedException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Public } from '../common/auth/auth-user';
import { PrismaService } from '../common/prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

// ── Pure, unit-tested signature check ─────────────────────────────────────────────────────────

export function verifySignature(secret: string, rawBody: Buffer, header: string | undefined): boolean {
  if (!header?.startsWith('sha256=')) return false;
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`);
  const given = Buffer.from(header);
  // timingSafeEqual throws on different lengths, so check the length first.
  return expected.length === given.length && timingSafeEqual(expected, given);
}

type DeliveryResult = 'processed' | 'duplicate' | 'ignored';
interface Payload {
  action?: string;
  repository?: { id: number };
  [key: string]: unknown;
}

// ── Service ───────────────────────────────────────────────────────────────────────────────────

export class WebhookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly webhookSecret: string | undefined, // sanitized: from validated configuration
  ) {}

  verify(rawBody: Buffer | undefined, signature: string | undefined): boolean {
    // No secret configured → every webhook is rejected (fail closed).
    return !!rawBody && !!this.webhookSecret && verifySignature(this.webhookSecret, rawBody, signature);
  }

  async handle(deliveryId: string, event: string, payload: Payload): Promise<DeliveryResult> {
    // Record the delivery first: the unique id is the de-duplication mechanism.
    try {
      await this.prisma.githubDelivery.create({
        data: {
          id: deliveryId,
          event,
          action: payload.action ?? null,
          repoId: payload.repository ? BigInt(payload.repository.id) : null,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return 'duplicate';
      throw e;
    }

    // Only repositories this platform created for a team are acted on.
    const repo = payload.repository
      ? await this.prisma.projectRepo.findUnique({ where: { githubRepoId: BigInt(payload.repository.id) } })
      : null;
    if (!repo) {
      await this.done(deliveryId);
      return 'ignored';
    }

    try {
      switch (event) {
        case 'pull_request': // link PR → task (by key in title or branch), move task to review, queue AI review
        case 'workflow_run': // CI status → gates "done" on the linked task
        case 'check_suite':
        case 'push':
          /* handlers omitted */
          break;
        default:
          break;
      }
      await this.done(deliveryId);
      this.realtime.emitToProject(repo.projectId, 'github:updated', { projectId: repo.projectId });
      return 'processed';
    } catch (e) {
      await this.prisma.githubDelivery.update({
        where: { id: deliveryId },
        data: { error: (e as Error).message.slice(0, 500) },
      });
      throw e;
    }
  }

  private done(id: string) {
    return this.prisma.githubDelivery.update({ where: { id }, data: { processedAt: new Date() } });
  }
}

// ── Controller: thin, no user auth, no rate limit (GitHub sends bursts), signature required ──

@Controller()
export class GithubWebhookController {
  constructor(private readonly webhooks: WebhookService) {}

  /** Authenticated by HMAC signature, not by a user token. */
  @Public()
  @SkipThrottle()
  @Post('github/webhook')
  @HttpCode(200)
  async webhook(
    @Req() req: RawBodyRequest<Request>, // the app is created with { rawBody: true }
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Headers('x-github-event') event: string | undefined,
    @Headers('x-github-delivery') delivery: string | undefined,
  ) {
    if (!this.webhooks.verify(req.rawBody, signature)) throw new UnauthorizedException('Bad signature.');
    if (!event || !delivery) return { ok: true, result: 'ignored' };
    return { ok: true, result: await this.webhooks.handle(delivery, event, req.body as Payload) };
  }
}
