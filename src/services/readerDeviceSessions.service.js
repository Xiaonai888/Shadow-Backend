import crypto from 'node:crypto'
import { supabase } from '../config/supabase.js'
import { requireReaderDeviceKeyValue } from '../middleware/readerDeviceKey.middleware.js'
import { verifyReaderNetworkTicket } from './readerNetworkTicket.service.js'
import { recordReaderActivitySecurityAlert } from './readerActivitySecurityAlerts.service.js'

const SESSION_IDLE_DAYS = 30
const SESSION_MAX_DAYS = 60
const TOUCH_INTERVAL_MS = 5 * 60 * 1000
const SESSION_IDLE_DURATION_MS = SESSION_IDLE_DAYS * 24 * 60 * 60 * 1000
const SESSION_MAX_DURATION_MS = SESSION_MAX_DAYS * 24 * 60 * 60 * 1000
const SESSION_VALIDATION_CACHE_MS = 30 * 1000
const SESSION_VALIDATION_CACHE_LIMIT = 5000

const sessionValidationCache = new Map()
const sessionValidationInFlight = new Map()
let sessionValidationRevision = 0

function getDeviceInfo(req) {
  const agent = String(req.headers['user-agent'] || '').slice(0, 1000)
  const browser = /Edg\//i.test(agent) ? 'Edge' : /Firefox\//i.test(agent) ? 'Firefox' : /CriOS\//i.test(agent) ? 'Chrome' : /Chrome\//i.test(agent) ? 'Chrome' : /Safari\//i.test(agent) ? 'Safari' : 'Unknown browser'
  const os = /Android/i.test(agent) ? 'Android' : /iPhone|iPad|iPod/i.test(agent) ? 'iOS' : /Windows/i.test(agent) ? 'Windows' : /Mac OS|Macintosh/i.test(agent) ? 'macOS' : /Linux/i.test(agent) ? 'Linux' : 'Unknown OS'
  return {
    browser_name: browser,
    os_name: os,
    device_label: `${browser} on ${os}`,
    last_user_agent: agent,
    last_ip: String(req.ip || req.socket?.remoteAddress || '').slice(0, 100),
  }
}

function sessionValidationKey(decoded) {
  return [
    decoded?.user_id || '',
    decoded?.session_id || '',
    decoded?.device_id || '',
    decoded?.jwt_id || '',
  ].join(':')
}

function sessionValidationIdentity(decoded) {
  return {
    userId: String(decoded?.user_id || ''),
    sessionId: String(decoded?.session_id || ''),
    deviceId: String(decoded?.device_id || ''),
    jwtId: String(decoded?.jwt_id || ''),
  }
}

function readSessionValidationCache(decoded) {
  const key = sessionValidationKey(decoded)
  const cached = sessionValidationCache.get(key)

  if (!cached) return null

  const now = Date.now()
  if (cached.expiresAt <= now || cached.sessionExpiresAt <= now) {
    sessionValidationCache.delete(key)
    return null
  }

  return cached.result
}

function writeSessionValidationCache(decoded, sessionExpiresAt, expectedRevision = sessionValidationRevision) {
  if (expectedRevision !== sessionValidationRevision) return

  const key = sessionValidationKey(decoded)
  const sessionExpiry = new Date(sessionExpiresAt).getTime()

  if (!Number.isFinite(sessionExpiry) || sessionExpiry <= Date.now()) return

  if (sessionValidationCache.size >= SESSION_VALIDATION_CACHE_LIMIT) {
    sessionValidationCache.delete(sessionValidationCache.keys().next().value)
  }

  const identity = sessionValidationIdentity(decoded)

  sessionValidationCache.set(key, {
    ...identity,
    result: {
      ok: true,
      sessionId: decoded.session_id,
      deviceId: decoded.device_id,
    },
    expiresAt: Math.min(Date.now() + SESSION_VALIDATION_CACHE_MS, sessionExpiry),
    sessionExpiresAt: sessionExpiry,
  })
}

function matchesSessionInvalidation(entry, userId, deviceId, sessionIds) {
  if (!entry) return false
  if (userId && entry.userId !== userId) return false
  if (deviceId && entry.deviceId !== deviceId) return false
  if (sessionIds.size && !sessionIds.has(entry.sessionId)) return false
  return true
}

export function invalidateReaderSessionValidationCache({
  userId = '',
  deviceId = '',
  sessionIds = [],
} = {}) {
  const safeUserId = String(userId || '')
  const safeDeviceId = String(deviceId || '')
  const safeSessionIds = new Set(
    (Array.isArray(sessionIds) ? sessionIds : [sessionIds])
      .map((value) => String(value || '').trim())
      .filter(Boolean)
  )

  sessionValidationRevision += 1

  if (!safeUserId && !safeDeviceId && safeSessionIds.size === 0) {
    sessionValidationCache.clear()
    sessionValidationInFlight.clear()
    return
  }

  for (const [key, entry] of sessionValidationCache) {
    if (matchesSessionInvalidation(entry, safeUserId, safeDeviceId, safeSessionIds)) {
      sessionValidationCache.delete(key)
    }
  }

  for (const [key, entry] of sessionValidationInFlight) {
    if (matchesSessionInvalidation(entry, safeUserId, safeDeviceId, safeSessionIds)) {
      sessionValidationInFlight.delete(key)
    }
  }
}

// Reader Device Recovery
export async function listReaderRecoveryDevices(userId, deviceKey) {
  const keyHash = crypto
    .createHash('sha256')
    .update(requireReaderDeviceKeyValue(deviceKey))
    .digest('hex')

  const now = Date.now()

  const { data: sessions, error } = await supabase
    .from('reader_sessions')
    .select('device_id,last_seen_at,created_at')
    .eq('user_id', userId)
    .is('revoked_at', null)
    .gt('expires_at', new Date(now).toISOString())
    .gt(
      'last_seen_at',
      new Date(now - SESSION_IDLE_DURATION_MS).toISOString()
    )
    .gt(
      'created_at',
      new Date(now - SESSION_MAX_DURATION_MS).toISOString()
    )
    .order('last_seen_at', { ascending: false })
    .limit(20)

  if (error) throw error

  const latest = new Map()

  for (const session of sessions || []) {
    if (!latest.has(session.device_id)) {
      latest.set(
        session.device_id,
        session.last_seen_at
      )
    }
  }

  const ids = [...latest.keys()]

  if (
    ids.length > 5 ||
    (sessions || []).length >= 20
  ) {
    throw new Error(
      'READER_RECOVERY_OVER_LIMIT_REVIEW_REQUIRED'
    )
  }

  if (!ids.length) {
    return {
      needs_target: false,
      devices: [],
    }
  }

  const { data: devices, error: deviceError } =
    await supabase
      .from('reader_devices')
      .select(
        'id,device_key_hash,device_label,browser_name,os_name'
      )
      .eq('user_id', userId)
      .in('id', ids)

  if (deviceError) throw deviceError

  if ((devices || []).length !== ids.length) {
    throw new Error(
      'READER_RECOVERY_DEVICE_LIST_INCOMPLETE'
    )
  }

  const byId = new Map(
    devices.map(device => [device.id, device])
  )

  const currentIsActive = devices.some(
    device => device.device_key_hash === keyHash
  )

  return {
    needs_target:
      ids.length === 5 && !currentIsActive,

    devices: ids
      .filter(
        id => byId.get(id).device_key_hash !== keyHash
      )
      .map(id => ({
        id,
        device_label:
          byId.get(id).device_label || 'Unknown device',

        browser_name:
          byId.get(id).browser_name || '',

        os_name:
          byId.get(id).os_name || '',

        last_seen_at: latest.get(id),
      })),
  }
}

export async function recoverReaderDeviceSession({
  req,
  userId,
  deviceKey,
  challengeId,
  targetDeviceId,
}) {
  const key = requireReaderDeviceKeyValue(deviceKey)
  const info = getDeviceInfo(req)

  const { data, error } = await supabase
    .rpc('reader_recover_device_session_v1', {
      p_user_id: userId,
      p_challenge_id: challengeId,
      p_target_device_id: targetDeviceId || null,

      p_device_key_hash: crypto
        .createHash('sha256')
        .update(key)
        .digest('hex'),

      p_device_label: info.device_label,
      p_browser_name: info.browser_name,
      p_os_name: info.os_name,
      p_last_ip: info.last_ip,
      p_last_user_agent: info.last_user_agent,
      p_jwt_id: crypto.randomUUID(),
    })
    .single()

  if (error) throw error

  if (
    !data?.device_id ||
    !data?.session_id ||
    !data?.jwt_id ||
    !data?.expires_at
  ) {
    throw new Error(
      'Reader recovery returned incomplete session data'
    )
  }

  invalidateReaderSessionValidationCache({
    userId,
  })

  return {
    deviceKey: key,
    deviceId: data.device_id,
    sessionId: data.session_id,
    jwtId: data.jwt_id,
    expiresAt: data.expires_at,
  }
}

export async function createReaderDeviceSession({ req, userId, deviceKey }) {
  const key = requireReaderDeviceKeyValue(deviceKey)
  const deviceInfo = getDeviceInfo(req)
  const jwtId = crypto.randomUUID()

  const verifiedNetwork = verifyReaderNetworkTicket(
    req.body?.networkTicket,
    key
  )

  const rpcParams = {
    p_user_id: userId,
    p_device_key_hash: crypto.createHash('sha256').update(key).digest('hex'),
    p_device_label: deviceInfo.device_label,
    p_browser_name: deviceInfo.browser_name,
    p_os_name: deviceInfo.os_name,
    p_last_ip: deviceInfo.last_ip,
    p_last_user_agent: deviceInfo.last_user_agent,
    p_jwt_id: jwtId,
  }

  let result

  if (verifiedNetwork) {
    result = await supabase.rpc(
      'reader_register_device_session_network_v1',
      {
        ...rpcParams,
        p_last_ip: verifiedNetwork.ip,
        p_verified_country: verifiedNetwork.country,
      }
    ).single()

    if (
      result.error &&
      ['PGRST202', '42883', '42703', '42501']
        .includes(result.error.code)
    ) {
      console.warn(
        'READER_NETWORK_RPC_UNAVAILABLE',
        result.error.code
      )

      result = await supabase.rpc(
        'reader_register_device_session_v2',
        rpcParams
      ).single()
    }
  } else {
    result = await supabase.rpc(
      'reader_register_device_session_v2',
      rpcParams
    ).single()
  }

  const { data, error } = result

  if (error) {
    if (String(error.message || '').includes('READER_SESSION_LIMIT_REACHED')) {
      const limitError = new Error('Maximum 5 active sessions')
      limitError.code = 'READER_SESSION_LIMIT_REACHED'
      throw limitError
    }
    throw error
  }

  if (!data?.device_id || !data?.session_id || !data?.jwt_id || !data?.expires_at) {
    throw new Error('Reader session registration returned incomplete data')
  }
    invalidateReaderSessionValidationCache({
    userId,
    deviceId: data.device_id,
  })

  if (verifiedNetwork && data.country_changed === true) {
    try {
      await recordReaderActivitySecurityAlert({
        userId,
        reason: 'session_risk',
      })
    } catch {
      console.warn('READER_NETWORK_ALERT_UNAVAILABLE')
    }
  }

  writeSessionValidationCache(
    {
      user_id: userId,
      session_id: data.session_id,
      device_id: data.device_id,
      jwt_id: data.jwt_id,
    },
    data.expires_at
  )

  return {
    deviceKey: key,
    deviceId: data.device_id,
    sessionId: data.session_id,
    jwtId: data.jwt_id,
    expiresAt: data.expires_at,
  }
}

export async function validateReaderDeviceSession(decoded) {
  if (!decoded?.user_id || !decoded?.session_id || !decoded?.device_id || !decoded?.jwt_id) {
    return { ok: false, code: 'READER_SESSION_REQUIRED' }
  }

  const cached = readSessionValidationCache(decoded)
  if (cached) return cached

  const cacheKey = sessionValidationKey(decoded)
  const pendingEntry = sessionValidationInFlight.get(cacheKey)
  if (pendingEntry?.promise) return pendingEntry.promise

  const identity = sessionValidationIdentity(decoded)
  const validationRevision = sessionValidationRevision

  const cacheInvalidSession = (code) => {
    const result = { ok: false, code }
    if (validationRevision !== sessionValidationRevision) return result

    const expiresAt = Date.now() + 15 * 1000
    if (sessionValidationCache.size >= SESSION_VALIDATION_CACHE_LIMIT) {
      sessionValidationCache.delete(sessionValidationCache.keys().next().value)
    }
    sessionValidationCache.set(cacheKey, {
      ...identity,
      result,
      expiresAt,
      sessionExpiresAt: expiresAt,
    })
    return result
  }

  const validation = (async () => {
    const { data: session, error } = await supabase
      .from('reader_sessions')
      .select('id,created_at,last_seen_at,expires_at,revoked_at')
      .eq('id', decoded.session_id)
      .eq('user_id', decoded.user_id)
      .eq('device_id', decoded.device_id)
      .eq('jwt_id', decoded.jwt_id)
      .maybeSingle()

    if (error) throw error
    if (!session || session.revoked_at) {
      return cacheInvalidSession('READER_SESSION_REVOKED')
    }

    const nowMs = Date.now()
    const createdMs = new Date(session.created_at).getTime()
    const seenMs = new Date(session.last_seen_at).getTime()
    const expiryMs = new Date(session.expires_at).getTime()
    const absoluteExpiry = createdMs + SESSION_MAX_DURATION_MS
    const effectiveExpiry = Math.min(expiryMs, seenMs + SESSION_IDLE_DURATION_MS, absoluteExpiry)
    if (!session.created_at || !session.last_seen_at || !session.expires_at ||
        !Number.isFinite(effectiveExpiry) || effectiveExpiry <= nowMs) {
      return cacheInvalidSession('READER_SESSION_EXPIRED')
    }

    let sessionExpiresAt = new Date(effectiveExpiry).toISOString()

    if (nowMs - seenMs >= TOUCH_INTERVAL_MS) {
      const now = new Date(nowMs).toISOString()
      const requestedExpiry = new Date(Math.min(nowMs + SESSION_IDLE_DURATION_MS, absoluteExpiry)).toISOString()
      const { data: touched, error: touchError } = await supabase
        .from('reader_sessions')
        .update({
          last_seen_at: now,
          expires_at: requestedExpiry,
        })
        .eq('id', session.id)
        .is('revoked_at', null)
        .gt('expires_at', now)
        .gt('last_seen_at', new Date(nowMs - SESSION_IDLE_DURATION_MS).toISOString())
        .gt('created_at', new Date(nowMs - SESSION_MAX_DURATION_MS).toISOString())
        .select('id,expires_at')
        .maybeSingle()

      if (touchError) throw touchError
      if (!touched) {
        return cacheInvalidSession('READER_SESSION_REVOKED')
      }
      // Trust the actual DB expiry, including the SQL trigger's cap.
      const savedExpiry = new Date(touched.expires_at).getTime()
      if (!touched.expires_at || !Number.isFinite(savedExpiry) || savedExpiry <= Date.now()) {
        return cacheInvalidSession('READER_SESSION_EXPIRED')
      }
      sessionExpiresAt = new Date(Math.min(savedExpiry, absoluteExpiry)).toISOString()

      const deviceTouchCutoff = new Date(nowMs - 15 * 60 * 1000).toISOString()
      const { error: deviceError } = await supabase
        .from('reader_devices')
        .update({ last_seen_at: now })
        .eq('id', decoded.device_id)
        .eq('user_id', decoded.user_id)
        .or(`last_seen_at.is.null,last_seen_at.lt.${deviceTouchCutoff}`)

      if (deviceError) throw deviceError
    }

    if (new Date(sessionExpiresAt).getTime() <= Date.now()) {
      return cacheInvalidSession('READER_SESSION_EXPIRED')
    }
    writeSessionValidationCache(decoded, sessionExpiresAt, validationRevision)

    return {
      ok: true,
      sessionId: session.id,
      deviceId: decoded.device_id,
    }
  })()

  sessionValidationInFlight.set(cacheKey, {
    ...identity,
    revision: validationRevision,
    promise: validation,
  })

  try {
    return await validation
  } finally {
    const current = sessionValidationInFlight.get(cacheKey)
    if (current?.promise === validation) {
      sessionValidationInFlight.delete(cacheKey)
    }
  }
}
