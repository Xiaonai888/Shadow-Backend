// Pure, bounded chat-expiry polling policy. No timer, database or side effects.
// This feature must remain opt-in because expiring a message is time sensitive.
export const CHAT_AUTO_DELETE_BASE_MS = 2 * 60 * 1000
export const CHAT_AUTO_DELETE_MAX_IDLE_MS = 4 * 60 * 1000
const MAX_FAILURE_MS = 5 * 60 * 1000
const MAX_FAILURES = 3

// Only an explicit successful RPC count of zero is an empty result.
// Unknown/malformed replies must not authorize a slower recovery cadence.
export function chatAutoDeleteOutcome(result) {
  if (result?.ok !== true || result?.skipped === true) return 'unavailable'
  const n = result.expired_messages
  if (!Number.isSafeInteger(n) || n < 0) return 'unavailable'
  return n === 0 ? 'empty' : 'work'
}

export function createChatAutoDeleteIdlePolicy({
  enabled = () => false,
  baseMs = CHAT_AUTO_DELETE_BASE_MS,
  maxIdleMs = CHAT_AUTO_DELETE_MAX_IDLE_MS,
  afterEmpty = 3,
} = {}) {
  if (typeof enabled !== 'function' || !Number.isSafeInteger(baseMs) || baseMs < 1000 ||
      !Number.isSafeInteger(maxIdleMs) || maxIdleMs < baseMs || maxIdleMs > 5 * 60 * 1000 ||
      !Number.isSafeInteger(afterEmpty) || afterEmpty < 2) {
    throw new TypeError('CHAT_AUTO_DELETE_POLICY_INVALID')
  }
  let empty = 0
  let failures = 0
  return Object.freeze({
    next(result) {
      // The original failure retry limit and cadence are preserved.
      if (result?.ok === false) {
        failures = Math.min(MAX_FAILURES, failures + 1)
        empty = 0
        return Math.min(MAX_FAILURE_MS, baseMs * 2 ** failures)
      }
      failures = 0
      const outcome = chatAutoDeleteOutcome(result)
      if (outcome === 'empty' && enabled() === true) {
        empty = Math.min(afterEmpty, empty + 1)
        return empty >= afterEmpty ? maxIdleMs : baseMs
      }
      empty = 0
      return baseMs
    },
    reset() { empty = 0; failures = 0 },
  })
}
