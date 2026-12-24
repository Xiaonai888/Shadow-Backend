// Reuses the existing dedicated withdrawal bot. Dry-run unless --apply is passed.
const token = (process.env.TELEGRAM_WITHDRAWAL_BOT_TOKEN || '').trim()
const secret = (process.env.TELEGRAM_WITHDRAWAL_NATIVE_QR_WEBHOOK_SECRET || '').trim()
const group = (process.env.TELEGRAM_WITHDRAWAL_REPORT_CHAT_ID || '').trim()
const base = (process.env.WITHDRAWAL_TELEGRAM_PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || '').trim()
const apply = process.argv.includes('--apply')
async function api(method, payload = {}) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(15000),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || data?.ok !== true) throw new Error(`${method} failed (HTTP ${res.status}, Telegram ${data?.error_code || 'unknown'})`)
  return data.result
}
async function main() {
  if (!token || !/^[A-Za-z0-9_-]{32,256}$/.test(secret) || !/^-100\d+$/.test(group)) throw new Error('Withdrawal token, webhook secret, or supergroup ID missing/invalid')
  if (token === (process.env.TELEGRAM_BOT_TOKEN || '').trim() || token === (process.env.TELEGRAM_AUTHOR_STORE_BOT_TOKEN || '').trim()) throw new Error('Refusing to modify a shared Telegram bot webhook')
  const url = new URL(base)
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Public HTTPS Backend URL required')
  const target = new URL('/api/author-store/telegram/withdrawal-webhook', url.origin).href
  const me = await api('getMe')
  if (String(me.username || '').toLowerCase() !== 'shadowwithdrawalnotifybot') throw new Error('Wrong bot identity')
  const membership = await api('getChatMember', { chat_id: group, user_id: me.id })
  if (membership.status !== 'administrator') throw new Error('Add Withdrawal Bot as group administrator before enabling callbacks')
  const current = await api('getWebhookInfo')
  if (current.url && current.url !== target) throw new Error('Different webhook already exists. Review it before making changes.')
  console.log('Bot identity: PASS')
  console.log('Group administrator: PASS')
  console.log('Target webhook:', target)
  console.log('Existing webhook:', current.url ? 'matches target' : 'not set')
  console.log('Allowed update types: callback_query, message (ForceReply photo/text in UI demo)')
  if (!apply) { console.log('Dry run only. Use --apply after deployment.'); return }
  const probe = await fetch(target, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(15000) })
  if (probe.status !== 403) throw new Error(`Webhook route failed closed check (HTTP ${probe.status})`)
  await api('setWebhook', { url: target, secret_token: secret, allowed_updates: ['callback_query', 'message'], max_connections: 1, drop_pending_updates: false })
  const info = await api('getWebhookInfo')
  if (info.url !== target) throw new Error('Webhook not confirmed')
  console.log('Withdrawal webhook registered: PASS')
  console.log('Pending updates:', info.pending_update_count)
}
main().catch(e => { console.error('FAIL:', e?.message?.replace(/\b\d+(?::|%3a)[A-Za-z0-9_-]+/gi, '[REDACTED]') || 'Unknown error'); process.exitCode = 1 })
