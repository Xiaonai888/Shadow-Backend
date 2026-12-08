import {createHmac,timingSafeEqual} from 'node:crypto'
import {EXTERNAL_SCAN_MAX_BYTES,EXTERNAL_SCAN_CLOCK_SKEW_MS,externalScanError} from './securityReportExternalPolicy.js'
// Exact protocol: HMAC-SHA256(key, UTF8('shadow-security-scan-v1\n'+repo+'\n'+timestamp+'\n') + raw HTTP body).
// timestamp is Unix milliseconds as a decimal string. Signature is 64 lowercase hex chars.
// Call before JSON parsing, storage, or any privileged operation; TLS required at the future route.
export function verifyExternalScan({policy,repo,timestamp,signature,rawBody,now=Date.now()}={}) {
  if(!policy?.enabled) throw externalScanError('EXTERNAL_SCAN_DISABLED',503)
  if(!Buffer.isBuffer(rawBody)||rawBody.length<2||rawBody.length>EXTERNAL_SCAN_MAX_BYTES) throw externalScanError('EXTERNAL_SCAN_BODY_INVALID',400)
  const key=typeof repo==='string'?policy.keyFor(repo):null
  if(!key||typeof timestamp!=='string'||!/^\d{13}$/.test(timestamp)||!Number.isSafeInteger(now)||Math.abs(now-Number(timestamp))>EXTERNAL_SCAN_CLOCK_SKEW_MS||typeof signature!=='string'||!/^[a-f0-9]{64}$/.test(signature)) throw externalScanError('EXTERNAL_SCAN_AUTH_FAILED',401)
  const expected=createHmac('sha256',key).update(`shadow-security-scan-v1\n${repo}\n${timestamp}\n`).update(rawBody).digest()
  if(!timingSafeEqual(expected,Buffer.from(signature,'hex'))) throw externalScanError('EXTERNAL_SCAN_AUTH_FAILED',401)
  return true
}
