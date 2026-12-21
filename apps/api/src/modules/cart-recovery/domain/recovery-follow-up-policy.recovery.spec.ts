import test from "node:test";
import assert from "node:assert/strict";
import { recoveryFollowUpSchedule } from "./recovery-follow-up-policy.js";

test("Zyon_REC_02", () => {
  const monday = new Date("2026-12-21T10:00:00-03:00");
  const schedule = recoveryFollowUpSchedule(monday);
  assert.deepEqual(schedule, [
    { step: 1, dueAt: new Date("2026-12-22T10:00:00-03:00"), expiresAt: new Date("2026-12-24T10:00:00-03:00") },
    { step: 2, dueAt: new Date("2026-12-24T10:00:00-03:00"), expiresAt: new Date("2026-12-25T10:00:00-03:00") },
  ]);
  assert.equal(monday.toISOString(), "2026-12-21T13:00:00.000Z");
  const open = (ms: number) => schedule.filter(s => s.dueAt.getTime() <= ms && ms < s.expiresAt.getTime()).map(s => s.step);
  const hour = 3600_000;
  assert.deepEqual(open(+monday + 24 * hour - 1), []);
  assert.deepEqual(open(+monday + 24 * hour), [1]);
  assert.deepEqual(open(+monday + 72 * hour - 1), [1]);
  assert.deepEqual(open(+monday + 72 * hour), [2]);
  assert.deepEqual(open(+monday + 96 * hour - 1), [2]);
  assert.deepEqual(open(+monday + 96 * hour), []);
});

test("invalid acceptance time and date overflow cannot produce reminders", () => {
  for (const time of [new Date(NaN), new Date(8_640_000_000_000_000 - 72 * 3600_000)]) {
    assert.throws(() => recoveryFollowUpSchedule(time), /invalid_recovery_acceptance/);
  }
});

test("the schedule crosses month boundaries without losing the first acceptance milliseconds", () => {
  const schedule = recoveryFollowUpSchedule(new Date("2026-12-31T23:59:59.999Z"));
  assert.equal(schedule[0].dueAt.toISOString(), "2027-01-01T23:59:59.999Z");
  assert.equal(schedule[1].expiresAt.toISOString(), "2027-01-04T23:59:59.999Z");
});
