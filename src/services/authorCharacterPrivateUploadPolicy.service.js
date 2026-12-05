import { parseObjectKey } from '../../cloudflare/character-media/policy.mjs'
export const UPLOAD_AUD = 'shadow-character-private-upload'
export const UPLOAD_ISSUER = 'shadow-backend'
export const UPLOAD_SECONDS = 600
const error = (code,statusCode=400) => Object.assign(new Error('Invalid character media request.'),{code,statusCode})
export function uploadSpec(body) {
  const kind=body?.kind, size=body?.file_size
  if (!['profile','gallery'].includes(kind)||body?.mime_type!=='image/webp') throw error('CHARACTER_MEDIA_TYPE',415)
  if (!Number.isSafeInteger(size)||size<16||size>(kind==='profile'?204800:512000)) throw error('CHARACTER_MEDIA_SIZE',413)
  return {kind,size}
}
export function validateUploadClaims(claims,owner,authorId) {
  if (claims?.v!==1 || typeof owner!=='string'||!owner||claims.owner!==owner || claims.authorId!==String(authorId)) throw error('CHARACTER_MEDIA_OWNER_MISMATCH',403)
  const {kind,size}=uploadSpec({kind:claims.kind,file_size:claims.size,mime_type:'image/webp'})
  const key=claims.tempKey
  const parsed=typeof key==='string'&&key.startsWith('character-private-temp/')?parseObjectKey(key.replace(/^character-private-temp\//,'author-characters/')):null
  if(!parsed||parsed.kind!==kind||parsed.authorId!==String(authorId)) throw error('CHARACTER_MEDIA_INVALID_KEY')
  return {kind,size,tempKey:key}
}
export function validateGrantRefs(refs) {
  if (!Array.isArray(refs)||refs.length<1||refs.length>5||refs.some(ref=>typeof ref!=='string'||ref.length>2048||!ref.startsWith('https://'))||new Set(refs).size!==refs.length) throw error('CHARACTER_MEDIA_INVALID_REFS')
  return refs
}
// Requested references are only selectors. Every returned row must be an authorized DB record.
export function authorizeGrantRows(refs,rows,authorId) {
  validateGrantRefs(refs)
  if(!Array.isArray(rows)||rows.length!==refs.length)throw error('CHARACTER_MEDIA_NOT_FOUND',404)
  const map=new Map(rows.map(r=>[r.url,r]))
  return refs.map(ref=>{
    const row=map.get(ref),p=parseObjectKey(row?.object_key)
    if(!row||String(row.author_id)!==String(authorId)||!['staged','attached'].includes(row.state)||!p||p.authorId!==String(authorId)||p.kind!==row.kind)throw error('CHARACTER_MEDIA_NOT_FOUND',404)
    return row
  })
}
