// Caller supplies trusted synchronized time and approved tolerances; no network calls.
export function checkFreshness({ eventMs, nowMs, maxAgeMs, maxFutureMs }) {
  if (![eventMs, nowMs, maxAgeMs, maxFutureMs].every(Number.isSafeInteger) || eventMs < 0 || nowMs < 0 || maxAgeMs <= 0 || maxFutureMs < 0) return { ok: false, reason: 'INVALID_TIME' };
  const ageMs = nowMs - eventMs;
  if (ageMs < -maxFutureMs) return { ok: false, reason: 'CLOCK_SKEW', ageMs };
  if (ageMs >= maxAgeMs) return { ok: false, reason: 'STALE_DATA', ageMs };
  return { ok: true, reason: 'FRESH', ageMs };
}
