// Optional server-side transport optimization. Both counter evaluations still
// run inside the SQL wrapper. Never cache, skip or predict rate-limit outcomes.
export async function evaluateSpamGuardDual({
  db, guardKey, scope, identity, requestPath, method,
  threshold, windowSeconds, ipFallbackMultiplier,
} = {}) {
  if (typeof db?.rpc !== 'function' || identity?.identityType !== 'visitor' ||
      !identity.ipAddress || !identity.visitorId || guardKey !== `visitor:${identity.visitorId}` ||
      typeof scope !== 'string' || !scope ||
      ['account_access', 'payment_actions'].includes(scope)) {
    throw new TypeError('DUAL_SPAM_GUARD_INVALID_REQUEST')
  }

  const { data, error } = await db.rpc('evaluate_spam_guard_dual_v1', {
    p_guard_key: guardKey,
    p_scope: scope,
    p_ip_address: identity.ipAddress,
    p_visitor_id: identity.visitorId,
    p_endpoint: requestPath,
    p_method: method,
    p_threshold: threshold,
    p_window_seconds: windowSeconds,
    p_ip_fallback_multiplier: ipFallbackMultiplier,
  })
  if (error) throw error

  const payload = Array.isArray(data) ? data[0] : data
  const expectedFallbackScope = `${scope}_ip_fallback`
  const fallback = payload?.scope === expectedFallbackScope
  const expectedKey = fallback ? `ip:${identity.ipAddress}` : guardKey
  const expectedType = fallback ? 'ip_fallback' : 'visitor'

  if (!payload || typeof payload !== 'object' ||
      (payload.scope !== scope && !fallback) ||
      payload.guard_key !== expectedKey ||
      payload.identity_type !== expectedType ||
      !payload.result || typeof payload.result.allowed !== 'boolean' ||
      (fallback && payload.result.allowed !== false)) {
    throw new Error('DUAL_SPAM_GUARD_INVALID_RESPONSE')
  }

  return {
    result: payload.result,
    scope: payload.scope,
    guardKey: payload.guard_key,
    identityType: payload.identity_type,
  }
}
