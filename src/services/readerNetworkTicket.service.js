import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'

// Advisory network metadata only. Never use this as an auth credential,
// device key, payment-country classification, or grounds to reject a login.
export function verifyReaderNetworkTicket(ticket, deviceKey, {
  secret = process.env.READER_NETWORK_TICKET_SECRET || '',
  now = Date.now(),
} = {}) {
  if (typeof secret !== 'string' || secret.length < 32 || typeof ticket !== 'string' || ticket.length > 1024 || typeof deviceKey !== 'string' || !/^[a-f0-9]{64}$/.test(deviceKey)) return null
  const parts = ticket.split('.')
  if (parts.length !== 2 || !parts.every(p => /^[A-Za-z0-9_-]+$/.test(p))) return null
  const [encoded, signature] = parts
  try {
    const received = Buffer.from(signature, 'base64url')
    const expected = createHmac('sha256', secret).update(encoded).digest()
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null
    const data = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
    const nowSeconds = Math.floor(now / 1000)
    if (data?.aud !== 'shadow-reader-network-v1' || !Number.isSafeInteger(data.iat) || data.iat > nowSeconds + 10 || data.iat < nowSeconds - 120) return null
    if (data.device !== createHash('sha256').update(deviceKey).digest('hex')) return null
    if (typeof data.ip !== 'string' || data.ip.length > 45 || !isIP(data.ip)) return null
    const country = typeof data.country === 'string' && /^[A-Z]{2}$/.test(data.country) && !['XX','ZZ'].includes(data.country) ? data.country : null
    return { ip: data.ip, country }
  } catch { return null }
}
