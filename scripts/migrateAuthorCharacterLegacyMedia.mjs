// Explicit maintenance CLI, never import from server.js or schedule automatically.
import 'dotenv/config'
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import { supabase } from '../src/config/supabase.js'
import { migrateLegacyRow } from '../src/services/authorCharacterLegacyMigrationPolicy.service.mjs'
import { parseObjectKey } from '../cloudflare/character-media/policy.mjs'
const args=process.argv.slice(2)
let copy=false,after='',limit=20
for(let i=0;i<args.length;i++) {
  const a=args[i]
  if(a==='--copy')copy=true
  else if(a==='--after'){after=args[++i];if(!parseObjectKey(after))throw Error('INVALID_CURSOR')}
  else if(a==='--limit'){limit=Number(args[++i]);if(!Number.isInteger(limit)||limit<1||limit>20)throw Error('INVALID_LIMIT')}
  else throw Error('UNKNOWN_ARGUMENT')
}
const env=key=>String(process.env[key]||'').trim()
const publicBucket=env('R2_BUCKET_NAME'),privateBucket=env('CHARACTER_MEDIA_R2_BUCKET_NAME'),legacyBase=env('R2_PUBLIC_URL')
if(!publicBucket||!privateBucket||publicBucket===privateBucket||privateBucket===env('CHARACTER_SEO_R2_BUCKET_NAME')||!legacyBase||!env('R2_ACCOUNT_ID'))throw Error('INVALID_BUCKET_CONFIGURATION')
const base=new URL(legacyBase)
if(base.protocol!=='https:'||base.username||base.password||base.search||base.hash)throw Error('INVALID_PUBLIC_BASE')
// Freeze character writes/cleanup across ALL backend instances before copying.
// This flag is an operator acknowledgement, not an actual distributed lock.
if(copy&&(env('CHARACTER_MEDIA_MIGRATION_MAINTENANCE_CONFIRMED')!=='true'||env('AUTHOR_CHARACTER_MEDIA_CLEANUP_ENABLED')==='true'))throw Error('MAINTENANCE_CONFIRMATION_REQUIRED')
function client(prefix){
 const accessKeyId=env(prefix+'ACCESS_KEY_ID'),secretAccessKey=env(prefix+'SECRET_ACCESS_KEY')
 if(!accessKeyId||!secretAccessKey)throw Error('R2_CREDENTIALS_REQUIRED')
 return new S3Client({region:'auto',endpoint:`https://${env('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`,credentials:{accessKeyId,secretAccessKey},maxAttempts:2,requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED'})
}
const pub=client('R2_'),priv=client('CHARACTER_MEDIA_R2_'),options=()=>({abortSignal:AbortSignal.timeout(20000)})
const read=(c,bucket)=>async(key,expected)=>{
 let o
 try{o=await c.send(new GetObjectCommand({Bucket:bucket,Key:key}),options())}catch(e){if(e?.name==='NoSuchKey'||e?.$metadata?.httpStatusCode===404&&e?.name==='NotFound')return null;throw e}
 if(!o.Body||o.ContentLength!==expected||o.ContentType!=='image/webp'){o.Body?.destroy?.();throw Error('OBJECT_METADATA_MISMATCH')}
 const chunks=[];let size=0
 try{for await(const chunk of o.Body){size+=chunk.length;if(size>expected)throw Error('OBJECT_TOO_LARGE');chunks.push(Buffer.from(chunk))}}catch(e){o.Body.destroy?.();throw e}
 if(size!==expected)throw Error('OBJECT_LENGTH_MISMATCH')
 return {bytes:Buffer.concat(chunks,size),contentType:o.ContentType}
}
const columns='url,object_key,author_id,kind,bytes,state'
async function stillEligible(row){
 const {data,error}=await supabase.from('author_character_media').select(columns).eq('object_key',row.object_key).maybeSingle().abortSignal(AbortSignal.timeout(15000))
 if(error)throw error
 return !!data&&columns.split(',').every(k=>data[k]===row[k])
}
async function main(){
 let query=supabase.from('author_character_media').select(columns).in('state',['attached','staged']).not('url','like','https://character-media.invalid/%').order('object_key',{ascending:true}).limit(limit)
 if(after)query=query.gt('object_key',after)
 const {data,error}=await query.abortSignal(AbortSignal.timeout(20000));if(error)throw error
 if(!Array.isArray(data)||data.length>limit)throw Error('INVALID_INVENTORY')
 const counts={};let failures=0
 for(const row of data){
  let status
  try{status=await migrateLegacyRow(row,{legacyBase,readPublic:read(pub,publicBucket),readPrivate:read(priv,privateBucket),stillEligible,copy,
   createPrivate:async(key,bytes)=>{try{await priv.send(new PutObjectCommand({Bucket:privateBucket,Key:key,Body:bytes,ContentType:'image/webp',CacheControl:'private, no-store',IfNoneMatch:'*'}),options())}catch(e){if(e?.$metadata?.httpStatusCode!==412)throw e}}})}
  catch(e){status=e.code||e.message||'FAILED';failures++}
  if(status==='PRIVATE_ONLY_UNVERIFIED')failures++
  counts[status]=(counts[status]||0)+1
 }
 // Cursor is intentionally printed only to the local operator console, not sent to a public service.
 // Stop on a failed batch; re-run the same cursor after resolving the problem.
 console.log(JSON.stringify({mode:copy?'COPY':'CHECK',count:data.length,counts,failures,done:failures===0&&data.length<limit,next_after:failures===0&&data.length===limit?data.at(-1).object_key:null,public_deletions:0},null,2))
 if(failures)process.exitCode=1
}
try{await main()}catch(e){console.error('[character-migration]',e.code||e.name||'ERROR');process.exitCode=1}finally{pub.destroy();priv.destroy()}
