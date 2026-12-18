const PREFIX = 'SHADOW_AI_KNOWLEDGE_FOLDER_'
const deny = (res, status, code) => res.status(status).json({ ok: false, code: PREFIX + code })
function noQuery(req, res, next) {
  if (Object.keys(req.query || {}).length) return deny(res, 400, 'INVALID')
  return next()
}
function jsonBody(req, res, next) {
  if (!req.is('application/json')) return deny(res, 415, 'INVALID')
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) return deny(res, 400, 'INVALID')
    if (Buffer.byteLength(JSON.stringify(req.body), 'utf8') > 2048) return deny(res, 413, 'INPUT_LIMIT')
  } catch { return deny(res, 400, 'INVALID') }
  return next()
}
function owner(req, res, next) {
  return req.admin?.role === 'owner' ? next() : deny(res, 403, 'OWNER_REQUIRED')
}

export function registerShadowKnowledgeFolderRoutes({ router, rateLimit, ipKeyGenerator, requireAdminPermission, folders } = {}) {
  if (!['get', 'post', 'patch', 'delete'].every(key => typeof router?.[key] === 'function') ||
    typeof rateLimit !== 'function' || typeof ipKeyGenerator !== 'function' || typeof requireAdminPermission !== 'function' ||
    !['list', 'read', 'create', 'rename', 'remove'].every(key => typeof folders?.[key] === 'function')) throw new TypeError('Knowledge folder route dependencies required')
  // These metadata-only endpoints are intentionally independent of the existing
  // Word preview, Q&A publishing and batch test limiter budgets.
  const guard = (limit, keyGenerator) => rateLimit({
    windowMs: 60000, limit, keyGenerator, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { ok: false, code: PREFIX + 'RATE_LIMITED' },
  })
  const edge = guard(30, req => ipKeyGenerator(req.ip))
  const read = guard(15, req => String(req.admin.admin_id))
  const write = guard(6, req => String(req.admin.admin_id))
  const view = requireAdminPermission('system_control.view')
  const manage = requireAdminPermission('system_control.manage')
  const wrap = (fn, success = 200) => async (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    res.set('Vary', 'Authorization')
    if (typeof req.admin?.admin_id !== 'string' || !req.admin.admin_id.trim()) return deny(res, 401, 'ADMIN_REQUIRED')
    try { return res.status(success).json({ ...await fn(req), ok: true }) }
    catch (error) {
      const known = /^SHADOW_AI_KNOWLEDGE_FOLDER_[A-Z0-9_]{1,48}$/u.test(error?.code || '') &&
        Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 600
      return res.status(known ? error.statusCode : 503).json({ ok: false, code: known ? error.code : PREFIX + 'UNAVAILABLE' })
    }
  }
  router.get('/folders', edge, view, read, wrap(req => folders.list(req.admin.admin_id, req.query || {})))
  router.get('/folders/:id', edge, view, read, noQuery, wrap(req => folders.read(req.admin.admin_id, req.params.id)))
  router.post('/folders', edge, manage, write, noQuery, jsonBody, wrap(req => folders.create(req.admin.admin_id, req.body), 201))
  router.patch('/folders/:id', edge, manage, write, noQuery, jsonBody, wrap(req => folders.rename(req.admin.admin_id, req.params.id, req.body)))
  router.delete('/folders/:id', edge, manage, owner, write, noQuery, jsonBody, wrap(req => folders.remove(req.admin.admin_id, req.params.id, req.body)))
  return router
}
