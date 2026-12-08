import { DictionaryError, MAX_RELEASE_BYTES } from './dictionaryValidation.js';

export const MANIFEST_KEY='smart-dictionary/manifest.json';
const releaseKey=/^smart-dictionary\/releases\/[0-9a-f-]{36}\/[0-9a-f]{64}\.json$/u;
const unavailable=()=>new DictionaryError('Dictionary storage unavailable.',503,'DICTIONARY_STORAGE_UNAVAILABLE');
function keyCheck(key){if(key!==MANIFEST_KEY&&!releaseKey.test(key))throw new Error('Invalid dictionary object key');}
function status(e){return e?.$metadata?.httpStatusCode;}
function missing(e){return status(e)===404||['NoSuchKey','NotFound'].includes(e?.name);}
function conflict(e){return status(e)===412||e?.name==='PreconditionFailed'||(status(e)===409&&e?.name==='ConditionalRequestConflict');}
export function createDictionaryStaticStore({send,GetObjectCommand,PutObjectCommand,bucket}){
  if(typeof send!=='function'||!bucket||!GetObjectCommand||!PutObjectCommand)throw Error('Dictionary R2 adapter required');
  return Object.freeze({
    async read(key){keyCheck(key);const limit=key===MANIFEST_KEY?4096:MAX_RELEASE_BYTES;let result;
      try{result=await send(new GetObjectCommand({Bucket:bucket,Key:key}));}catch(e){if(missing(e))return null;throw unavailable();}
      try{if(!result.Body||!result.ETag||!Number.isSafeInteger(result.ContentLength)||result.ContentLength<1||result.ContentLength>limit)throw unavailable();
        const chunks=[];let size=0;for await(const chunk of result.Body){const bytes=Buffer.from(chunk);size+=bytes.length;if(size>limit)throw unavailable();chunks.push(bytes);}if(size!==result.ContentLength)throw unavailable();
        return {bytes:Buffer.concat(chunks),etag:result.ETag};
      }catch{result.Body?.destroy?.();throw unavailable();}
    },
    async write(key,bytes,{etag=null}={}){keyCheck(key);if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>(key===MANIFEST_KEY?4096:MAX_RELEASE_BYTES))throw unavailable();
      if(key!==MANIFEST_KEY&&etag!==null)throw Error('Immutable release cannot be overwritten');
      try{await send(new PutObjectCommand({Bucket:bucket,Key:key,Body:bytes,ContentType:'application/json; charset=utf-8',CacheControl:key===MANIFEST_KEY?'no-store, max-age=0':'public, max-age=31536000, immutable',...(etag===null?{IfNoneMatch:'*'}:{IfMatch:etag})}));return true;}catch(e){if(conflict(e))return false;throw unavailable();}
    }
  });
}
// Lazy: missing optional config must not break existing Shadow backend startup.
// Use a dedicated public dictionary bucket. Never put private assets in it.
export function createConfiguredDictionaryStore(env=process.env){
  let pending;
  async function init(){if(!pending)pending=(async()=>{
    const account=String(env.R2_ACCOUNT_ID||'').trim(),bucket=String(env.R2_SMART_DICTIONARY_BUCKET_NAME||'').trim();
    const accessKeyId=String(env.R2_SMART_DICTIONARY_ACCESS_KEY_ID||'').trim(),secretAccessKey=String(env.R2_SMART_DICTIONARY_SECRET_ACCESS_KEY||'').trim();
    if(!/^[a-f0-9]{32}$/iu.test(account)||!bucket||!accessKeyId||!secretAccessKey||[env.R2_BUCKET_NAME,env.R2_PRIVATE_BUCKET_NAME,env.R2_SUPPORT_CHAT_BUCKET_NAME].some(x=>String(x||'').trim()===bucket))throw unavailable();
    const {S3Client,GetObjectCommand,PutObjectCommand}=await import('@aws-sdk/client-s3');
    const client=new S3Client({region:'auto',endpoint:`https://${account}.r2.cloudflarestorage.com`,credentials:{accessKeyId,secretAccessKey},maxAttempts:2});
    return createDictionaryStaticStore({bucket,GetObjectCommand,PutObjectCommand,send:cmd=>client.send(cmd,{abortSignal:AbortSignal.timeout(20000)})});
  })().catch(()=>{pending=null;throw unavailable();});return pending;}
  return Object.freeze({read:async(...a)=>(await init()).read(...a),write:async(...a)=>(await init()).write(...a)});
}
