import { timingSafeEqual } from 'node:crypto'

const secretPattern = /^[A-Za-z0-9_-]{32,256}$/
export function validManagedTelegramSecret(expected, supplied) {
  if (typeof expected !== 'string' || typeof supplied !== 'string' || !secretPattern.test(expected) || !secretPattern.test(supplied)) return false
  const a = Buffer.from(expected), b = Buffer.from(supplied)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function createManagedTelegramWebhook({ service, env = process.env, onError = () => {} } = {}) {
  if (typeof service?.handleVerifiedUpdate !== 'function') throw new TypeError('MANAGED_TELEGRAM_SERVICE_REQUIRED')
  return async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const secret = env.SOCIAL_AUTHOR_TELEGRAM_WEBHOOK_SECRET
    if (typeof secret !== 'string' || !secretPattern.test(secret)) return res.status(503).json({ ok: false })
    if (!validManagedTelegramSecret(secret, req.headers?.['x-telegram-bot-api-secret-token'])) return res.status(403).json({ ok: false })
    if (env.AUTHOR_AUTO_POST_API_ENABLED !== 'true') return res.status(503).json({ ok: false })
    const update = req.body
    if (!update || typeof update !== 'object' || Array.isArray(update) || !Number.isSafeInteger(update.update_id) || update.update_id < 0) return res.status(400).json({ ok: false })
    try {
      await service.handleVerifiedUpdate(update)
      return res.status(200).json({ ok: true })
    } catch (error) {
      const code = typeof error?.code === 'string' && /^AUTHOR_AUTO_POST_[A-Z0-9_]{1,100}$/.test(error.code) ? error.code : 'AUTHOR_AUTO_POST_TELEGRAM_WEBHOOK_FAILED'
      try { onError(code) } catch {}
      return res.status(503).json({ ok: false })
    }
  }
}
