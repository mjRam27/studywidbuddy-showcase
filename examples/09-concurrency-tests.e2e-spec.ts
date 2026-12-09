/**
 * Example 9: testing race conditions end to end.
 *
 * These tests boot the real NestJS app (same bootstrap as production: pipes, filters, guards,
 * cookies) against a real PostgreSQL test database, then fire requests *simultaneously* with
 * Promise.all and assert there is exactly one winner. Nothing in the data layer is mocked, so the
 * row locks, conditional updates and partial unique indexes are exercised for real.
 *
 * Sources: apps/api/test/learning.e2e-spec.ts, auth.e2e-spec.ts, tracks.e2e-spec.ts.
 * Sanitized: the three files are merged into one; the harness module (app bootstrap, database
 * reset, test-user registration, captured email) is referenced, not copied; the CSRF header
 * helper is imported by name only. Assertions are copied as written.
 */

import { ErrorCode } from '@studywidbuddy/shared';
import { bearer, createCourses, createHarness, csrf, Harness, registerUser, resetDatabase } from './harness';

describe('concurrency (e2e)', () => {
  let h: Harness;
  let courses: { courseId: string; lessonIds: string[] }[];

  beforeAll(async () => {
    h = await createHarness(); // full app + real Postgres + Redis; AI, GitHub and email are fakes
    await resetDatabase(h.prisma);
    courses = await createCourses(h.prisma, 6);
  });
  afterAll(() => h.close());

  const enroll = (u: { token: string }, courseId: string) =>
    h.http().post('/api/v1/enrollments').set(bearer(u)).send({ courseId, level: 'BEGINNER' });

  // ── Example 01: row lock on the user serialises enrollments ────────────────────────────────

  it('four-active-course rule holds under concurrent requests', async () => {
    const u = await registerUser(h);
    for (const c of courses.slice(0, 3)) await enroll(u, c.courseId).expect(201);

    // Three requests race for the single remaining slot.
    const results = await Promise.all(courses.slice(3, 6).map((c) => enroll(u, c.courseId)));

    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(2);
    expect(await h.prisma.enrollment.count({ where: { userId: u.id, status: 'ACTIVE' } })).toBe(4);
  });

  it('rejects a second active enrollment in the same course with a typed error code', async () => {
    const u = await registerUser(h);
    await enroll(u, courses[0].courseId).expect(201);
    const dup = await enroll(u, courses[0].courseId).expect(409);
    expect(dup.body.error.code).toBe(ErrorCode.ALREADY_ENROLLED);
  });

  // ── Example 02: conditional update on the refresh token ─────────────────────────────────────

  it('lets only one of two concurrent refreshes win', async () => {
    const u = await registerUser(h);
    const results = await Promise.all([
      h.http().post('/api/v1/auth/refresh').set('Cookie', u.cookie).set(csrf),
      h.http().post('/api/v1/auth/refresh').set('Cookie', u.cookie).set(csrf),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  // ── Database backstop: a partial unique index, tested below the service layer ──────────────
  //
  // From tracks.e2e-spec.ts: two versions of the same project track are created, then two
  // applications by the same user are inserted *directly through Prisma* at the same time,
  // bypassing every service check. The partial unique index ("one live application per track")
  // must still reject one of them:
  //
  //   const results = await Promise.allSettled([
  //     h.prisma.projectApplication.create({ data: row(version2) }),
  //     h.prisma.projectApplication.create({ data: row(version3) }),
  //   ]);
  //   expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);

  // ── Authorization: another user's resource is a 404, not a 403 ──────────────────────────────

  it("hides another user's enrollment", async () => {
    const owner = await registerUser(h);
    const other = await registerUser(h);
    const id = (await enroll(owner, courses[0].courseId).expect(201)).body.id;
    await h.http().get(`/api/v1/enrollments/${id}`).set(bearer(other)).expect(404);
    await h.http().post(`/api/v1/enrollments/${id}/deregister`).set(bearer(other)).expect(404);
  });
});
