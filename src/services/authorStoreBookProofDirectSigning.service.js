import { createHash, createHmac } from 'node:crypto'

const encode = value => encodeURIComponent(String(value)).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
const hash = value => createHash('sha256').update(value).digest('hex')
const hmac = (key, value) => createHmac('sha256', key).update(value).digest()

export function signBookProofPut(c, { key, mime, size, now = new Date() }) {
  if (!/^[a-z0-9-]+$/i.test(c?.accountId || '') || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(c.bucket || '') || !c.accessKeyId || !c.secretAccessKey) throw new Error('Private R2 configuration is unavailable')
  if (!/^author-book-proof-direct-temp\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/i.test(key) || !['image/jpeg','image/png','image/webp'].includes(mime) || !Number.isSafeInteger(size) || size < 16 || size > 5 * 1024 * 1024) throw new Error('Invalid private upload input')
  const host = `${c.accountId}.r2.cloudflarestorage.com`
  const date = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const day = date.slice(0, 8)
  const scope = `${day}/auto/s3/aws4_request`
  const path = `/${[c.bucket, ...key.split('/')].map(encode).join('/')}`
  const signed = 'content-length;content-type;host'
  const headers = `content-length:${size}\ncontent-type:${mime}\nhost:${host}\n`
  const params = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${c.accessKeyId}/${scope}`,
    'X-Amz-Date': date,
    'X-Amz-Expires': '300',
    'X-Amz-SignedHeaders': signed,
  }
  const query = Object.entries(params).map(([k,v]) => [encode(k),encode(v)]).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([k,v]) => `${k}=${v}`).join('&')
  const canonical = ['PUT', path, query, headers, signed, 'UNSIGNED-PAYLOAD'].join('\n')
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${c.secretAccessKey}`,day),'auto'),'s3'),'aws4_request')
  const signature = hmac(signingKey, ['AWS4-HMAC-SHA256',date,scope,hash(canonical)].join('\n')).toString('hex')
  return `https://${host}${path}?${query}&X-Amz-Signature=${signature}`
}
