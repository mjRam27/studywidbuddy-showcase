/**
 * Example 2: rotating refresh tokens with reuse detection.
 *
 * - The browser holds the refresh token only in an httpOnly cookie; the database holds only its SHA-256.
 * - Every refresh consumes the token and issues a new one in the same "family".
 * - Presenting a token that was already consumed means it was copied: the whole family is revoked,
 *   which signs out both the attacker and the real user.
 * - A conditional update makes "consume" atomic, so two concurrent refreshes can't both win.
 *
 * Source: apps/api/src/auth/refresh-tokens.service.ts and auth/crypto.ts.
 * Sanitized: configuration is reduced to one constructor value (the real code reads a validated
 * env object); cookie name, path and CSRF header handling live in the controller and are omitted.
 * Logic is otherwise unchanged.
 */

import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../common/prisma/prisma.service';

const DAY_MS = 86_400_000;

/** Opaque random token for cookies and email links. Only its SHA-256 is stored. */
const newOpaqueToken = () => randomBytes(32).toString('base64url');
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

@Injectable()
export class RefreshTokensService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ttlDays: number, // sanitized: comes from validated configuration
  ) {}

  async issue(userId: string, userAgent?: string, familyId: string = randomUUID()): Promise<string> {
    const token = newOpaqueToken();
    await this.prisma.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + this.ttlDays * DAY_MS),
        userAgent: userAgent?.slice(0, 300),
      },
    });
    return token;
  }

  /** Consumes `token` and returns the user id plus a fresh token. Throws 401 on any problem. */
  async rotate(token: string, userAgent?: string): Promise<{ userId: string; token: string }> {
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (!row) throw new UnauthorizedException('Please sign in again.');

    // Reuse of a consumed or revoked token → treat as theft.
    if (row.revokedAt || row.rotatedAt) {
      await this.revokeFamily(row.familyId);
      throw new UnauthorizedException('Please sign in again.');
    }
    if (row.expiresAt <= new Date()) throw new UnauthorizedException('Your session has expired. Please sign in again.');

    // Conditional update: only one concurrent request can consume this token.
    const consumed = await this.prisma.refreshToken.updateMany({
      where: { id: row.id, rotatedAt: null, revokedAt: null },
      data: { rotatedAt: new Date() },
    });
    if (consumed.count !== 1) {
      // Lost the race: someone else presented the same token at the same moment.
      await this.revokeFamily(row.familyId);
      throw new UnauthorizedException('Please sign in again.');
    }

    // Suspended accounts lose their sessions on the next refresh.
    const user = await this.prisma.user.findUnique({ where: { id: row.userId }, select: { status: true } });
    if (!user || user.status !== 'ACTIVE') {
      await this.revokeFamily(row.familyId);
      throw new UnauthorizedException('This account is not active.');
    }

    return { userId: row.userId, token: await this.issue(row.userId, userAgent, row.familyId) };
  }

  /** Used by password reset: every session everywhere ends. */
  async revokeAllForUser(userId: string) {
    await this.prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private async revokeFamily(familyId: string) {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}

// Covered by an E2E test: two refreshes with the same cookie fired with Promise.all
// return exactly one 200 and one 401 (see example 09).
