import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac, webcrypto } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { verifyReaderNetworkTicket } from '../services/readerNetworkTicket.service.js'
const secret = 'network-secret-test-only-32-characters'
const key = 'a'.repeat(64)
const now = 1800000000000
const base = { aud: 'shadow-reader-network-v1', iat: now / 1000, device: createHash('sha256').update(key).digest('hex'), ip: '203.0.113.9', country: 'KH' }
const sign = (changes = {}, signingSecret = secret) => {
  const body = Buffer.from(JSON.stringify({ ...base, ...changes })).toString('base64url')
  return `${body}.${createHmac('sha256', signingSecret).update(body).digest('base64url')}`
}
const verify = (ticket, deviceKey = key) => verifyReaderNetworkTicket(ticket, deviceKey, { secret, now })
test('valid signed IPv4 and country', () => assert.deepEqual(verify(sign()), {ip: base.ip, country: 'KH'}))
test('valid IPv6', () => assert.deepEqual(verify(sign({ip:'2001:db8::1'})), {ip:'2001:db8::1',country:'KH'}))
test('reject changed device key', () => assert.equal(verify(sign(), 'b'.repeat(64)), null))
test('reject wrong secret', () => assert.equal(verify(sign({}, 'different-secret')), null))
test('reject changed payload', () => {const [,sig] = sign().split('.');assert.equal(verify(`${Buffer.from(JSON.stringify({...base,country:'US'})).toString('base64url')}.${sig}`),null)})
test('reject expired ticket', () => assert.equal(verify(sign({iat:base.iat-121})),null))
test('reject future ticket', () => assert.equal(verify(sign({iat:base.iat+11})),null))
test('reject invalid audience', () => assert.equal(verify(sign({aud:'payment'})),null))
test('reject invalid IP', () => assert.equal(verify(sign({ip:'1.2.3.4, 5.6.7.8'})),null))
test('unknown country remains unknown', () => assert.deepEqual(verify(sign({country:'XX'})),{ip:base.ip,country:null}))
test('missing or malformed ticket is optional', () => {for(const value of [null,undefined,'','bad','a.b.c',{},'a'.repeat(1025)])assert.equal(verify(value),null)})
test('missing secret fails safely', () => assert.equal(verifyReaderNetworkTicket(sign(),key,{secret:'',now}),null))
// Optional integration test when running from the full delivery bundle.
const workerFile = new URL('../../../Cloudflare/reader-network-ticket.worker.js', import.meta.url)
let workerCode
try { workerCode = await readFile(workerFile, 'utf8') } catch {}
test('Cloudflare signer interoperates with backend verifier', {skip: !workerCode}, async () => {
  if (!globalThis.crypto) globalThis.crypto = webcrypto
  const { default: worker } = await import(`data:text/javascript;base64,${Buffer.from(workerCode).toString('base64')}`)
  const req = new Request('https://www.shadowerabook.site/api/reader-network-ticket',{method:'POST',headers:{Origin:'https://www.shadowerabook.site','Content-Type':'application/json','CF-Connecting-IP':base.ip},body:JSON.stringify({deviceKey:key,country:'US'})})
  Object.defineProperty(req,'cf',{value:{country:'KH'}})
  const response = await worker.fetch(req,{READER_NETWORK_TICKET_SECRET:secret})
  assert.equal(response.status,200)
  assert.equal(response.headers.get('Cache-Control'),'private, no-store, max-age=0')
  const result = await response.json()
  assert.deepEqual(verifyReaderNetworkTicket(result.ticket,key,{secret}),{ip:base.ip,country:'KH'})
})
