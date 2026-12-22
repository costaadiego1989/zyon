const HOUR_MS = 60 * 60 * 1000;

/** Offsets are relative to acceptance of the first message, never to scan time. */
export function recoveryFollowUpSchedule(firstSentAt: Date) {
  const accepted = firstSentAt.getTime();
  const expiresAt = new Date(accepted + 96 * HOUR_MS);
  if (!Number.isFinite(expiresAt.getTime())) throw new RangeError("invalid_recovery_acceptance");
  return [
    { step: 1, dueAt: new Date(accepted + 24 * HOUR_MS), expiresAt: new Date(accepted + 72 * HOUR_MS) },
    { step: 2, dueAt: new Date(accepted + 72 * HOUR_MS), expiresAt },
  ];
}
