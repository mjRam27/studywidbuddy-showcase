/**
 * Example 1: a business rule that holds under concurrency.
 *
 * Rule: a learner can have at most 4 ACTIVE courses, and at most one active enrollment per course.
 *
 * Three layers:
 *   1. a pure rule function (unit-tested without a database),
 *   2. a service that gathers the facts inside a transaction holding a row lock on the user,
 *   3. a partial unique index in PostgreSQL as the last line of defence.
 *
 * Source: apps/api/src/enrollments/enrollment-rules.ts, enrollments.service.ts and the initial migration.
 * Sanitized: an admin-only code path is removed; imports are shortened;
 * the follow-up "load the view" query and the ownership check before deregistering are omitted.
 * The engineering pattern is unchanged.
 */

import { EnrollmentStatus, Prisma, SkillLevel } from '@prisma/client';
import { ErrorCode, MAX_ACTIVE_COURSES } from '@studywidbuddy/shared'; // MAX_ACTIVE_COURSES = 4
import { conflict, notFound } from '../common/errors/domain-error';
import { PrismaService } from '../common/prisma/prisma.service';

// ── 1. Pure rule: facts in, decision (or a typed domain error) out ──────────────────────────

export function assertCanEnroll(facts: { activeCount: number; alreadyActiveInCourse: boolean }): void {
  if (facts.alreadyActiveInCourse) {
    throw conflict(ErrorCode.ALREADY_ENROLLED, "You're already taking this course.");
  }
  if (facts.activeCount >= MAX_ACTIVE_COURSES) {
    throw conflict(
      ErrorCode.ACTIVE_COURSE_LIMIT_REACHED,
      `You can have up to ${MAX_ACTIVE_COURSES} active courses. Complete or leave a course to start another.`,
      { active: facts.activeCount, max: MAX_ACTIVE_COURSES }, // returned to the client as error.details
    );
  }
}

// ── 2. Service: gather the facts under a row lock, then ask the rule ────────────────────────

export class EnrollmentsService {
  constructor(private readonly prisma: PrismaService) {}

  async enroll(userId: string, courseId: string, level: SkillLevel): Promise<string> {
    return this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // Serialise concurrent enrollments *for this user*: a second request waits here until the
      // first transaction commits, then sees its enrollment when it counts.
      // (Tagged template → parameterised query, no SQL injection.)
      await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;

      const course = await tx.course.findFirst({
        where: { id: courseId, publishedAt: { not: null } },
        select: { id: true },
      });
      if (!course) throw notFound('Course');

      const active = await tx.enrollment.findMany({
        where: { userId, status: EnrollmentStatus.ACTIVE },
        select: { courseId: true },
      });
      assertCanEnroll({
        activeCount: active.length,
        alreadyActiveInCourse: active.some((e) => e.courseId === courseId),
      });

      const created = await tx.enrollment.create({ data: { userId, courseId, level }, select: { id: true } });
      return created.id;
    });
  }

  /** Status changes use a conditional update, so two "leave course" clicks can't both succeed. */
  async deregister(enrollmentId: string): Promise<void> {
    const updated = await this.prisma.enrollment.updateMany({
      where: { id: enrollmentId, status: EnrollmentStatus.ACTIVE },
      data: { status: EnrollmentStatus.DEREGISTERED, leftAt: new Date() },
    });
    if (updated.count !== 1) {
      throw conflict(ErrorCode.ENROLLMENT_NOT_ACTIVE, 'This course is no longer active for you.');
    }
  }
}

// ── 3. Database backstop (hand-written SQL in a Prisma migration) ──────────────────────────
//
// Prisma's schema language can't express partial indexes, so they live in the migration SQL,
// and CI runs a schema/migration drift check so they can't silently go missing.
//
//   -- At most one ACTIVE enrollment per user per course.
//   CREATE UNIQUE INDEX "Enrollment_one_active_per_course"
//     ON "Enrollment" ("userId", "courseId") WHERE "status" = 'ACTIVE';
//
// The E2E test for this rule fires three enrollments at once for a learner with three active
// courses and asserts one 201, two 409s and exactly four ACTIVE rows (see example 09).
