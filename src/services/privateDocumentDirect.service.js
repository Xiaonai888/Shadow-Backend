import { createHash, createHmac, randomUUID } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { S3Client, HeadObjectCommand, GetObjectCommand, CopyObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'

const WORD_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const LIMITS = Object.freeze({ pdf: { mime: 'application/pdf', ext: 'pdf', min: 5, max: 50 * 1024 * 1024 }, word: { mime: WORD_MIME, ext: 'docx', min: 4, max: 2 * 1024 * 1024 } })
const ID = /^[a-zA-Z0-9_-]{4,128}$/
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const AUD = 'shadow-private-document-direct-v1'
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode })
const hash = v => createHash('sha256').update(v).digest('hex')
const hmac = (k,v) => createHmac('sha256',k).update(v).digest()
const enc = v => encodeURIComponent(String(v)).replace(/[!'()*]/g,c=>`%${c.charCodeAt(0).toString(16).toUpperCase()}`)
let client
function config() {
  const env = process.env
  const read = key => String(env[key] || '').trim()
  const privateAccess = read('R2_PRIVATE_ACCESS_KEY_ID')
  const privateSecret = read('R2_PRIVATE_SECRET_ACCESS_KEY')
  // Keep credential pairs together; never mix private and general keys.
  const usePrivate = Boolean(privateAccess || privateSecret)
  const c = {
    account: read('R2_ACCOUNT_ID'),
    access: usePrivate ? privateAccess : read('R2_ACCESS_KEY_ID'),
    secret: usePrivate ? privateSecret : read('R2_SECRET_ACCESS_KEY'),
    bucket: read('R2_PRIVATE_BUCKET_NAME'),
    publicBucket: read('R2_BUCKET_NAME'),
    jwtSecret: String(env.JWT_SECRET || '')
  }

  const errors = []
  if (String(env.MEDIA_DIRECT_UPLOAD_ENABLED || '').toLowerCase() !== 'true') errors.push('MEDIA_DIRECT_UPLOAD_ENABLED')
  if (!/^[a-z0-9-]+$/i.test(c.account)) errors.push('R2_ACCOUNT_ID')
  if (!c.access || !c.secret) errors.push(usePrivate ? 'R2_PRIVATE_CREDENTIALS' : 'R2_CREDENTIALS')
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(c.bucket)) errors.push('R2_PRIVATE_BUCKET_NAME')
  if (!c.publicBucket) errors.push('R2_BUCKET_NAME')
  if (c.bucket === c.publicBucket) errors.push('PRIVATE_BUCKET_MUST_BE_SEPARATE')
  if (!c.jwtSecret) errors.push('JWT_SECRET')

  if (errors.length) {
    // Report only configuration names, never credential values.
    console.error('PRIVATE_DOCUMENT_CONFIG_ERROR', errors)
    throw fail(503, 'Private direct document upload unavailable: ' + errors.join(', '))
  }
  return c
}
function policy(kind) { if (!Object.hasOwn(LIMITS,kind)) throw fail(400,'Invalid document type'); return LIMITS[kind] }
function identity({kind,owner,target}) { policy(kind); if (!ID.test(String(owner||'')) || typeof target !== 'string' || !target || target.length>256) throw fail(403,'Invalid document owner'); return {kind,owner:String(owner),target} }
function sizeValid(p,n) { return Number.isSafeInteger(n) && n>=p.min && n<=p.max }
function nameValid(p,name) { return typeof name==='string' && name.length<=255 && !/[\\/\u0000-\u001f\u007f]/u.test(name) && name.toLowerCase().endsWith(`.${p.ext}`) }
function stageKey(p) { return `private-document-direct-temp/${p.kind}/${p.owner}/${p.id}.${policy(p.kind).ext}` }
function tokenKey(c) { return hmac(c.jwtSecret,AUD) }
export function signDocumentPut(c,key,mime,size,now=new Date()) {
  const host=`${c.account}.r2.cloudflarestorage.com`, date=now.toISOString().replace(/[:-]|\.\d{3}/g,''), day=date.slice(0,8), scope=`${day}/auto/s3/aws4_request`
  const path=`/${[c.bucket,...key.split('/')].map(enc).join('/')}`, signed='content-length;content-type;host'
  const headers=`content-length:${size}\ncontent-type:${mime}\nhost:${host}\n`
  const params={'X-Amz-Algorithm':'AWS4-HMAC-SHA256','X-Amz-Credential':`${c.access}/${scope}`,'X-Amz-Date':date,'X-Amz-Expires':'900','X-Amz-SignedHeaders':signed}
  const query=Object.entries(params).map(([k,v])=>[enc(k),enc(v)]).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>`${k}=${v}`).join('&')
  const canonical=['PUT',path,query,headers,signed,'UNSIGNED-PAYLOAD'].join('\n')
  const signing=hmac(hmac(hmac(hmac(`AWS4${c.secret}`,day),'auto'),'s3'),'aws4_request')
  const signature=hmac(signing,['AWS4-HMAC-SHA256',date,scope,hash(canonical)].join('\n')).toString('hex')
  return `https://${host}${path}?${query}&X-Amz-Signature=${signature}`
}
function send(c,command,timeout=20000) {
  if (!client) client=new S3Client({region:'auto',endpoint:`https://${c.account}.r2.cloudflarestorage.com`,credentials:{accessKeyId:c.access,secretAccessKey:c.secret},maxAttempts:2})
  return client.send(command,{abortSignal:AbortSignal.timeout(timeout)})
}
export function initPrivateDocument(args) {
  const c=config(), ids=identity(args), p=policy(ids.kind)
  if (!sizeValid(p,args.fileSize) || !nameValid(p,args.fileName) || args.mimeType!==p.mime) throw fail(400,'Invalid document file, type or size')
  const claims={v:1,...ids,id:randomUUID(),name:args.fileName,size:args.fileSize,mime:p.mime}
  const upload_token=jwt.sign(claims,tokenKey(c),{algorithm:'HS256',audience:AUD,issuer:'shadow-backend',expiresIn:'30m'})
  return {upload_token,upload_url:signDocumentPut(c,stageKey(claims),p.mime,claims.size),expires_in_seconds:900}
}
export function verifyPrivateDocument(args) {
  const c=config(), ids=identity(args), p=policy(ids.kind)
  if(typeof args.uploadToken!=='string'||!args.uploadToken||args.uploadToken.length>4096)throw fail(400,'Invalid upload token')
  let claims
  try { claims=jwt.verify(args.uploadToken,tokenKey(c),{algorithms:['HS256'],audience:AUD,issuer:'shadow-backend'}) } catch { throw fail(400,'Document upload session expired or invalid') }
  if(claims?.v!==1||claims.kind!==ids.kind||claims.owner!==ids.owner||claims.target!==ids.target||!UUID.test(claims.id||'')||!sizeValid(p,claims.size)||!nameValid(p,claims.name)||claims.mime!==p.mime)throw fail(403,'Document upload does not belong to this request')
  return {c,claims}
}
async function verifiedHead(c,p) {
  const head=await send(c,new HeadObjectCommand({Bucket:c.bucket,Key:stageKey(p)}))
  if(!head.ETag||Number(head.ContentLength)!==p.size||head.ContentType!==p.mime)throw fail(400,'Uploaded document does not match the selected file')
  return head
}
async function readBounded(c,p,head,length,range) {
  const response=await send(c,new GetObjectCommand({Bucket:c.bucket,Key:stageKey(p),IfMatch:head.ETag,...(range?{Range:range}:{})}))
  if(!response.Body||response.ETag!==head.ETag||Number(response.ContentLength)!==length){response.Body?.destroy?.();throw fail(400,'Document changed or could not be verified')}
  const chunks=[];let count=0
  try{for await(const chunk of response.Body){count+=chunk.length;if(count>length)throw fail(400,'Document exceeds verified length');chunks.push(Buffer.from(chunk))}}finally{response.Body.destroy?.()}
  if(count!==length)throw fail(400,'Incomplete document')
  return Buffer.concat(chunks,count)
}
export function validPdfHeader(bytes) { return /%PDF-[0-9]\.[0-9]/.test(Buffer.from(bytes).toString('latin1')) }
export function pdfFinalPrefix(authorId,id) { if(!ID.test(authorId)||!UUID.test(id))throw fail(400,'Invalid PDF key');return `author-private-pdfs/${authorId}/${id}-` }
export async function promotePrivatePdf(args) {
  const {c,claims:p}=verifyPrivateDocument({...args,kind:'pdf'}),head=await verifiedHead(c,p)
  const length=Math.min(1024,p.size), header=await readBounded(c,p,head,length,`bytes=0-${length-1}`)
  if(!validPdfHeader(header))throw fail(400,'The file is not a valid PDF')
  const storageKey=`${pdfFinalPrefix(p.target,p.id)}${randomUUID()}.pdf`
  const fileName=p.name.replace(/\.pdf$/i,'').replace(/[^a-zA-Z0-9._ -]+/g,'').replace(/\s+/g,'-').slice(0,116)||'document'
  const safeName=`${fileName}.pdf`
  await send(c,new CopyObjectCommand({Bucket:c.bucket,Key:storageKey,CopySource:[c.bucket,...stageKey(p).split('/')].map(enc).join('/'),CopySourceIfMatch:head.ETag,MetadataDirective:'REPLACE',ContentType:p.mime,ContentDisposition:'inline',CacheControl:'private, no-store, no-cache, must-revalidate',Metadata:{author_page_id:p.target,original_file_name:safeName}}),90000)
  return {storageKey,fileName:safeName,mimeType:p.mime,fileSize:p.size,bucket:c.bucket}
}
export async function readPrivateWord(args) {
  const {c,claims:p}=verifyPrivateDocument({...args,kind:'word'}),head=await verifiedHead(c,p)
  const buffer=await readBounded(c,p,head,p.size)
  if(!buffer.subarray(0,4).equals(Buffer.from([80,75,3,4])))throw fail(400,'Invalid Word document')
  return {buffer,name:p.name,mime:p.mime}
}
export async function cleanupPrivateDocument(args) {
  const {c,claims}=verifyPrivateDocument(args)
  await send(c,new DeleteObjectCommand({Bucket:c.bucket,Key:stageKey(claims)}))
}
