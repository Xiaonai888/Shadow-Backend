// Private R2 signed GET; no image proxy through Render. No additional npm dependency.
// Call only AFTER author ownership or owner page access is checked by the controller.
import { createHash, createHmac } from 'node:crypto'
import { isDirectPayoutReceiptPath, verifySavedPayoutReceipt } from './adminStoryPayoutReceiptDirect.service.js'
const encode=v=>encodeURIComponent(String(v)).replace(/[!'()*]/g,c=>`%${c.charCodeAt(0).toString(16).toUpperCase()}`)
const hash=v=>createHash('sha256').update(v).digest('hex')
const hmac=(k,v)=>createHmac('sha256',k).update(v).digest()
const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode})
export async function getPrivatePayoutReceiptReadUrl(payoutId,path) {
  if(!isDirectPayoutReceiptPath(payoutId,path)) throw fail(400,'Invalid private receipt')
  const account=String(process.env.R2_ACCOUNT_ID||'').trim(), bucket=String(process.env.R2_PRIVATE_BUCKET_NAME||'').trim(), access=String(process.env.R2_PRIVATE_ACCESS_KEY_ID||'').trim(), secret=String(process.env.R2_PRIVATE_SECRET_ACCESS_KEY||'').trim()
  if(!/^[a-z0-9-]+$/i.test(account)||!/^[a-z0-9][a-z0-9-]{1,62}$/.test(bucket)||bucket===String(process.env.R2_BUCKET_NAME||'').trim()||!access||!secret) throw fail(503,'Private receipt storage unavailable')
  await verifySavedPayoutReceipt(payoutId,path)
  const host=`${account}.r2.cloudflarestorage.com`, date=new Date().toISOString().replace(/[:-]|\.\d{3}/g,''), day=date.slice(0,8), scope=`${day}/auto/s3/aws4_request`
  const uri=`/${[bucket,...path.split('/')].map(encode).join('/')}`
  const params={'X-Amz-Algorithm':'AWS4-HMAC-SHA256','X-Amz-Credential':`${access}/${scope}`,'X-Amz-Date':date,'X-Amz-Expires':'120','X-Amz-SignedHeaders':'host'}
  const query=Object.entries(params).map(([k,v])=>[encode(k),encode(v)]).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>`${k}=${v}`).join('&')
  const canonical=['GET',uri,query,`host:${host}\n`,'host','UNSIGNED-PAYLOAD'].join('\n')
  const signing=hmac(hmac(hmac(hmac(`AWS4${secret}`,day),'auto'),'s3'),'aws4_request')
  const sig=hmac(signing,['AWS4-HMAC-SHA256',date,scope,hash(canonical)].join('\n')).toString('hex')
  return {receipt_url:`https://${host}${uri}?${query}&X-Amz-Signature=${sig}`,expires_in_seconds:120}
}
