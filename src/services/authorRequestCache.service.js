const cache = new Map()

const MAX_CACHE_ENTRIES = 1000
const MAX_CACHE_BYTES = 8 * 1024 * 1024
const MAX_ENTRY_BYTES = 512 * 1024
const MAX_PENDING_ENTRIES = 128

function normalizeUserId(req) {
  return String(
    req?.user?.user_id ||
      req?.user?.id ||
      ''
  ).trim()
}

function normalizeVariant(value) {
  if (value === null || value === undefined) return ''

  if (typeof value === 'string') {
    return value.trim()
  }

  return JSON.stringify(value)
}

function buildKey(namespace, userId, variant) {
  return [
    String(namespace || '').trim(),
    String(userId || '').trim(),
    normalizeVariant(variant),
  ].join(':')
}

function getEntry(key) {
  let entry = cache.get(key)

  if (!entry) {
    entry = {
      value: null,
      bytes: 0,
      expiresAt: 0,
      request: null,
      version: 0,
      lastAccessAt: Date.now(),
    }
    cache.set(key, entry)
  }

  entry.lastAccessAt = Date.now()
  return entry
}

function resultBytes(result) {
  try {
    return Buffer.byteLength(JSON.stringify(result), 'utf8')
  } catch {
    return Infinity
  }
}

function pruneCache(now = Date.now(), protectedEntry = null) {
  let bytes = 0
  const candidates = []

  for (const [key, entry] of cache) {
    if (entry !== protectedEntry && entry.expiresAt <= now) {
      entry.value = null
      entry.bytes = 0
      if (!entry.request) {
        cache.delete(key)
        continue
      }
    }
    bytes += entry.bytes
    if (entry !== protectedEntry && !entry.request) {
      candidates.push([key, entry.lastAccessAt])
    }
  }

  if (cache.size <= MAX_CACHE_ENTRIES && bytes <= MAX_CACHE_BYTES) return

  candidates.sort((a, b) => a[1] - b[1])
  for (const [key] of candidates) {
    if (cache.size <= MAX_CACHE_ENTRIES && bytes <= MAX_CACHE_BYTES) break
    const entry = cache.get(key)
    if (entry && !entry.request) {
      bytes -= entry.bytes
      cache.delete(key)
    }
  }
}

function createCapturedResponse() {
  let statusCode = 200
  let body
  let bodySent = false
  const headers = {}

  const captured = {
    status(code) {
      const nextCode = Number(code)

      if (Number.isInteger(nextCode)) {
        statusCode = nextCode
      }

      return captured
    },

    set(field, value) {
      if (
        field &&
        typeof field === 'object' &&
        !Array.isArray(field)
      ) {
        for (const [key, item] of Object.entries(field)) {
          headers[String(key)] = item
        }

        return captured
      }

      if (field) {
        headers[String(field)] = value
      }

      return captured
    },

    header(field, value) {
      return captured.set(field, value)
    },

    json(value) {
      body = value
      bodySent = true
      return value
    },

    send(value) {
      body = value
      bodySent = true
      return value
    },

    get result() {
      return {
        statusCode,
        headers,
        body,
        bodySent,
      }
    },
  }

  return captured
}

function replayResult(res, result) {
  for (const [key, value] of Object.entries(
    result.headers || {}
  )) {
    res.set(key, value)
  }

  res.set('Cache-Control', 'private, no-store')

  return res
    .status(result.statusCode || 200)
    .json(result.body)
}

async function executeHandler(req, handler) {
  const captured = createCapturedResponse()

  await handler(req, captured)

  const result = captured.result

  if (!result.bodySent) {
    throw new Error(
      'Cached author handler completed without a JSON response'
    )
  }

  return result
}

export async function serveAuthorCachedJson({
  req,
  res,
  namespace,
  ttlMs,
  variant = '',
  handler,
}) {
  if (typeof handler !== 'function') {
    throw new Error('Cached author handler is required')
  }

  const userId = normalizeUserId(req)
  const ttl = Math.max(0, Number(ttlMs || 0))

  if (!userId || !ttl) {
    return handler(req, res)
  }

  const key = buildKey(
    namespace,
    userId,
    variant
  )
  for (let attempt = 0; attempt < 3; attempt += 1) {
    pruneCache()
    if (!cache.has(key) &&
      [...cache.values()].filter(entry => entry.request).length >= MAX_PENDING_ENTRIES) {
      res.set('Cache-Control', 'private, no-store')
      return handler(req, res)
    }

    const entry = getEntry(key)
    if (entry.value && Date.now() < entry.expiresAt) {
      return replayResult(res, entry.value)
    }

    const requestVersion = entry.version
    if (!entry.request) {
      const request = executeHandler(req, handler)
        .then((result) => {
          if (cache.get(key) === entry && !entry.invalidated && entry.version === requestVersion &&
            result.statusCode >= 200 && result.statusCode < 300) {
            const bytes = resultBytes(result)
            if (bytes <= MAX_ENTRY_BYTES) {
              entry.value = result
              entry.bytes = bytes
              entry.expiresAt = Date.now() + ttl
            }
          }
          return result
        })
        .finally(() => {
          if (entry.request === request) entry.request = null
        })
      entry.request = request
    }

    let result
    try {
      result = await entry.request
    } catch (error) {
      if (cache.get(key) === entry && !entry.invalidated && entry.version === requestVersion) {
        pruneCache()
        throw error
      }
      continue
    }
    if (cache.get(key) === entry && !entry.invalidated && entry.version === requestVersion) {
      pruneCache(Date.now(), entry)
      return replayResult(res, result)
    }
  }

  res.set('Cache-Control', 'private, no-store')
  return res.status(503).json({ ok: false, message: 'Author data changed during read. Please retry.' })
}


export function updateAuthorRequestCache({
  userId,
  namespace = '',
  variant = '',
  updater,
} = {}) {
  const normalizedUserId = String(
    userId || ''
  ).trim()
  const normalizedNamespace = String(
    namespace || ''
  ).trim()

  if (
    !normalizedUserId ||
    !normalizedNamespace ||
    typeof updater !== 'function'
  ) {
    return false
  }

  const key = buildKey(
    normalizedNamespace,
    normalizedUserId,
    variant
  )
  const entry = cache.get(key)

  if (!entry) return false

  if (!entry.value || entry.expiresAt <= Date.now()) {
    entry.invalidated = true
    if (entry.request) {
      entry.version =
        Number(entry.version || 0) + 1
    }
    cache.delete(key)

    return false
  }

  const nextBody = updater(
    entry.value.body
  )

  if (nextBody === undefined) {
    return false
  }

  entry.version =
    Number(entry.version || 0) + 1
  entry.value = {
    ...entry.value,
    body: nextBody,
  }
  entry.bytes = resultBytes(entry.value)
  entry.lastAccessAt = Date.now()
  if (entry.bytes > MAX_ENTRY_BYTES) {
    entry.invalidated = true
    cache.delete(key)
    return false
  }
  pruneCache()

  return true
}

export function invalidateAuthorRequestCache({
  userId,
  namespace = '',
} = {}) {
  const normalizedUserId = String(
    userId || ''
  ).trim()
  const normalizedNamespace = String(
    namespace || ''
  ).trim()

  if (!normalizedUserId && !normalizedNamespace) {
    return
  }

  for (const key of cache.keys()) {
    const [
      keyNamespace,
      keyUserId,
    ] = key.split(':')

    if (
      normalizedUserId &&
      keyUserId !== normalizedUserId
    ) {
      continue
    }

    if (
      normalizedNamespace &&
      keyNamespace !== normalizedNamespace
    ) {
      continue
    }

    const entry = cache.get(key)
    if (entry) entry.invalidated = true
    cache.delete(key)
  }
}
