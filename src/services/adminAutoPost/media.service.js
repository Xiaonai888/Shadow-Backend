import { AutoPostError, requireUUID } from './validation.service.js'

// Register this category in the existing ADMIN_FEATURE_DIRECT_CATEGORIES registry
// during the integration batch: folder admin-auto-post, folderScoped true, 2 MiB.
// feature_target is the composer requestId, not a user-controlled storage path.
export const ADMIN_AUTO_POST_MEDIA_CATEGORY = 'admin_auto_post_image'
export const ADMIN_AUTO_POST_MEDIA_MAX = 2 * 1024 * 1024
const mimeFor = { jpg:'image/jpeg', png:'image/png', webp:'image/webp' }
const fail = (code='AAP_INVALID_MEDIA',status=400) => { throw new AutoPostError(code,status) }
const filename = /^\d+-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/i

export function createAdminAutoPostMediaVerifier({verifyFeature,head,publicOrigin}={}) {
  if(typeof verifyFeature!=='function'||typeof head!=='function')throw new TypeError('AAP_MEDIA_DEPENDENCIES')
  function origin(){
    let u
    try{u=new URL(typeof publicOrigin==='function'?publicOrigin():publicOrigin)}catch{fail('AAP_MEDIA_UNAVAILABLE',503)}
    if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)fail('AAP_MEDIA_UNAVAILABLE',503)
    return u.origin
  }
  return async function verifyMedia({actorId,requestId,proofs}={}) {
    const actor=requireUUID(actorId),request=requireUUID(requestId)
    if(!Array.isArray(proofs)||proofs.length>5||new Set(proofs).size!==proofs.length||proofs.some(p=>typeof p!=='string'||p.length<16||p.length>4096))fail()
    if(!proofs.length)return []
    const base=origin(),prefix=`admin-auto-post/${actor}/${request}/`,seen=new Set(),rows=[]
    // Authenticate all proof claims before touching storage. No caller URL or key is accepted.
    for(const proof of proofs){
      let verified
      try{verified=await verifyFeature({admin:{admin_id:actor},body:{feature_proof:proof}},ADMIN_AUTO_POST_MEDIA_CATEGORY,request)}catch(e){
        if(e?.statusCode===403)fail('AAP_MEDIA_OWNER_MISMATCH',403)
        if(e?.statusCode===400)fail('AAP_INVALID_MEDIA')
        fail('AAP_MEDIA_UNAVAILABLE',503)
      }
      const key=verified?.key
      if(typeof key!=='string'||!key.startsWith(prefix)||!filename.test(key.slice(prefix.length))||seen.has(key)||verified.url!==`${base}/${key}`)fail()
      seen.add(key); rows.push({key,url:`${base}/${key}`})
    }
    // At most five HEADs per request; no image body or Render upload.
    for(const row of rows){
      let stored
      try{stored=await head(row.key)}catch(e){if(e?.status===404)fail('AAP_MEDIA_NOT_FOUND',404);fail('AAP_MEDIA_UNAVAILABLE',503)}
      const ext=row.key.split('.').at(-1).toLowerCase()
      if(!Number.isSafeInteger(stored?.size)||stored.size<16||stored.size>ADMIN_AUTO_POST_MEDIA_MAX||stored.mime!==mimeFor[ext]||typeof stored.etag!=='string'||!stored.etag)fail()
    }
    return rows
  }
}
