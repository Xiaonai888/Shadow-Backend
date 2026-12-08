import { S3Client, PutObjectCommand, HeadObjectCommand, GetObjectCommand, CopyObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { randomUUID } from 'node:crypto'
import { parseObjectKey,parseObjectRef,objectRef,mintGrant,MEDIA_PREFIX,GRANT_SECONDS,isVerifiedWebpHeader } from '../../cloudflare/character-media/policy.mjs'
const error = (code,statusCode=503) => Object.assign(new Error('Character media is unavailable.'),{code,statusCode})
const requireKey = key => { const p=parseObjectKey(key);if(!p)throw error('CHARACTER_MEDIA_INVALID_KEY',400);return p }
let client, bucket
export const privateCharacterMediaEnabled = () => process.env.AUTHOR_CHARACTER_PRIVATE_MEDIA_ENABLED==='true'
function storage(){
  if(!privateCharacterMediaEnabled())throw error('CHARACTER_PRIVATE_MEDIA_NOT_ENABLED')
  const name=String(process.env.CHARACTER_MEDIA_R2_BUCKET_NAME||'').trim(),account=String(process.env.R2_ACCOUNT_ID||'').trim()
  const accessKeyId=String(process.env.CHARACTER_MEDIA_R2_ACCESS_KEY_ID||'').trim(),secretAccessKey=String(process.env.CHARACTER_MEDIA_R2_SECRET_ACCESS_KEY||'').trim()
  if(!name||name===process.env.R2_BUCKET_NAME||name===process.env.CHARACTER_SEO_R2_BUCKET_NAME||!account||!accessKeyId||!secretAccessKey)throw error('CHARACTER_PRIVATE_BUCKET_REQUIRED')
  if(!client){bucket=name;client=new S3Client({region:'auto',forcePathStyle:true,endpoint:`https://${account}.r2.cloudflarestorage.com`,credentials:{accessKeyId,secretAccessKey},maxAttempts:2,requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED'})}
  if(bucket!==name)throw error('CHARACTER_PRIVATE_BUCKET_CHANGED')
  return {client,bucket}
}
function tempInfo(key){
  if(typeof key!=='string'||!key.startsWith('character-private-temp/'))throw error('CHARACTER_MEDIA_INVALID_KEY',400)
  return requireKey(key.replace(/^character-private-temp\//,'author-characters/'))
}
export function newPrivateCharacterTempKey(authorId,kind){
  const key=`author-characters/${kind}/${authorId}/${Date.now()}-${randomUUID()}.webp`;requireKey(key)
  return key.replace(/^author-characters\//,'character-private-temp/')
}
export function newPrivateCharacterObjectKey(authorId,kind){
  const key=`author-characters/${kind}/${authorId}/${Date.now()}-${randomUUID()}.webp`;requireKey(key);return key
}
// Only call after requireUser + active author + quota/rate checks. Upload byte length and type are signed.
export async function presignPrivateCharacterUpload(key,size){
  const p=tempInfo(key);if(!Number.isSafeInteger(size)||size<16||size>p.maxBytes)throw error('CHARACTER_MEDIA_SIZE',413)
  const {client,bucket}=storage()
  return getSignedUrl(client,new PutObjectCommand({Bucket:bucket,Key:key,ContentType:'image/webp',ContentLength:size,CacheControl:'private, no-store'}),{expiresIn:300,signableHeaders:new Set(['content-type','content-length','cache-control'])})
}
// Verify the staged object and copy only the exact checked ETag. Both buckets are the same private bucket.
// Never delete the staged object until the DB registration succeeds; caller owns rollback of finalKey.
export async function finalizePrivateCharacterCopy({tempKey,finalKey,expectedBytes}){
  const from=tempInfo(tempKey),to=requireKey(finalKey)
  if(from.authorId!==to.authorId||from.kind!==to.kind||!Number.isSafeInteger(expectedBytes)||expectedBytes<16||expectedBytes>to.maxBytes)throw error('CHARACTER_MEDIA_INVALID_KEY',400)
  const {client,bucket}=storage(), opts=()=>({abortSignal:AbortSignal.timeout(15000)})
  const head=await client.send(new HeadObjectCommand({Bucket:bucket,Key:tempKey}),opts())
  if(head.ContentLength!==expectedBytes||head.ContentType!=='image/webp'||!head.ETag)throw error('CHARACTER_MEDIA_FILE_MISMATCH',400)
  const sample=await client.send(new GetObjectCommand({Bucket:bucket,Key:tempKey,Range:'bytes=0-15',IfMatch:head.ETag}),opts())
  if(sample.ContentLength!==16){sample.Body?.destroy?.();throw error('CHARACTER_MEDIA_INVALID_HEADER',415)}
  const bytes=await sample.Body.transformToByteArray()
  if(!isVerifiedWebpHeader(bytes,expectedBytes))throw error('CHARACTER_MEDIA_INVALID_HEADER',415)
  const copied=await client.send(new CopyObjectCommand({Bucket:bucket,Key:finalKey,CopySource:`${encodeURIComponent(bucket)}/${tempKey.split('/').map(encodeURIComponent).join('/')}`,CopySourceIfMatch:head.ETag,MetadataDirective:'REPLACE',ContentType:'image/webp',CacheControl:'private, no-store'}),opts())
  if(!copied.CopyObjectResult?.ETag)throw error('CHARACTER_MEDIA_COPY_UNCONFIRMED')
  return {ref:objectRef(finalKey),objectKey:finalKey,bytes:expectedBytes}
}
export async function deletePrivateCharacterObject(key){
  if(key?.startsWith('character-private-temp/'))tempInfo(key);else requireKey(key)
  const {client,bucket}=storage();await client.send(new DeleteObjectCommand({Bucket:bucket,Key:key}),{abortSignal:AbortSignal.timeout(15000)})
}
// TRUST BOUNDARY: ref MUST originate from a verified owner/public-reader RPC or a trusted finalized upload.
// Never expose a generic endpoint accepting client-supplied ref/key for signing.
export async function characterMediaGrant(ref,kind){
  storage() // fail closed if private mode not configured
  const p=parseObjectRef(ref,process.env.R2_PUBLIC_URL||'')
  if(!p||p.kind!==kind)throw error('CHARACTER_MEDIA_INVALID_REF')
  const origin=process.env.CHARACTER_MEDIA_SITE_ORIGIN||'https://www.shadowerabook.site'
  let u;try{u=new URL(origin)}catch{throw error('CHARACTER_MEDIA_ORIGIN_INVALID')}
  if(u.origin!==origin||u.protocol!=='https:'||u.username||u.password)throw error('CHARACTER_MEDIA_ORIGIN_INVALID')
  const grant=await mintGrant(p.key,process.env.CHARACTER_MEDIA_GRANT_SECRET)
  return {url:`${origin}${MEDIA_PREFIX}${p.key}`,grant,expires_in:GRANT_SECONDS}
}
export async function decorateAuthorizedCharacterMedia(row,{owner=false,detail=false}={}){
  // For owners preserve the stable references used by existing CRUD; never save a grant as a reference.
  const profile_media=await characterMediaGrant(row.profile_url,'profile')
  const gallery=detail?(row.gallery_urls||[]):[]
  if(!Array.isArray(gallery)||gallery.length>4)throw error('CHARACTER_MEDIA_INVALID_GALLERY')
  const gallery_media=await Promise.all(gallery.map(ref=>characterMediaGrant(ref,'gallery')))
  if(owner)return {...row,profile_media,...(detail?{gallery_media}:{})}
  // Reader projection must not leak any legacy public URL.
  const {profile_url,gallery_urls,...rest}=row
  return {...rest,profile_media,...(detail?{gallery_media}:{})}
}
