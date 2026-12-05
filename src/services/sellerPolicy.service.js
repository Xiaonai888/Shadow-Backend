// Shadow Seller Store, batch 06. Server-only; no feature activation.
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const RESERVED = new Set(['new','create','admin','settings','search','manage','api','me','null','undefined'])
export const SELLER_BOOK_LIMIT = 100
export const SELLER_CATEGORY_LIMIT = 10
export const SELLER_PAGE_SIZE = 20
export class SellerError extends Error {
  constructor(code, status=400) { super(code); this.name='SellerError'; this.code=code; this.status=status }
}
export function requireSellerReady(ready) { if (ready !== true) throw new SellerError('SELLER_NOT_READY',503) }
export function sellerUuid(v) {
  if (typeof v !== 'string' || !UUID.test(v)) throw new SellerError('SELLER_INVALID_ID')
  return v.toLowerCase()
}
export async function sellerActor(authenticate, context) {
  if (typeof authenticate !== 'function') throw new SellerError('SELLER_NOT_READY',503)
  const a = await authenticate(context)
  if (a?.authorized !== true) throw new SellerError('SELLER_UNAUTHORIZED',401)
  return sellerUuid(a.userId)
}
export function sellerObject(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SellerError('SELLER_INVALID_INPUT')
  return v
}
function str(v,max,min=0,trim=false) {
  if (typeof v !== 'string' || v.includes('\u0000')) throw new SellerError('SELLER_INVALID_TEXT')
  const s=trim?v.trim():v; const len=Array.from(s).length
  if (len<min || len>max) throw new SellerError('SELLER_INVALID_TEXT')
  return s
}
export function sellerSlug(v) {
  const s=str(v,40,3,true).toLowerCase()
  if (!/^[a-z0-9][a-z0-9_-]{2,39}$/.test(s)||RESERVED.has(s)) throw new SellerError('SELLER_INVALID_SLUG')
  return s
}
export function sellerAvatar(v) {
  if(v===null) return null
  const s=str(v,2048,1); let url
  try { url=new URL(s) } catch { throw new SellerError('SELLER_INVALID_AVATAR') }
  if(url.protocol!=='https:'||url.username||url.password||url.hash||/\s/u.test(s)) throw new SellerError('SELLER_INVALID_AVATAR')
  return s // HTTPS is not ownership proof; catalog service verifies with trusted adapter.
}
export function sellerProfile(input,{create=false}={}) {
  const o=sellerObject(input)
  return { ...(create?{slug:sellerSlug(o.slug)}:{}), name:str(o.name,50,1,true),
    bio:str(create?(o.bio??''):o.bio,250), avatar:sellerAvatar(create?(o.avatarUrl??null):o.avatarUrl) }
}
function order(v=0) { if(!Number.isInteger(v)||v<0||v>1000000) throw new SellerError('SELLER_INVALID_ORDER'); return v }
export function sellerBook(input) {
  const o=sellerObject(input)
  if(!['unspecified','short','long'].includes(o.storyLength)) throw new SellerError('SELLER_INVALID_LENGTH')
  if(!Array.isArray(o.categoryIds)||o.categoryIds.length>SELLER_CATEGORY_LIMIT) throw new SellerError('SELLER_INVALID_CATEGORIES')
  return {story:sellerUuid(o.storyId),description:str(o.description,2000),length:o.storyLength,order:order(o.displayOrder),categories:[...new Set(o.categoryIds.map(sellerUuid))]}
}
export function sellerCategory(input) {
  const o=sellerObject(input); const name=str(o.name,30,1,true)
  if(['all','pdf'].includes(name.toLowerCase())) throw new SellerError('SELLER_RESERVED_CATEGORY')
  return {category:o.categoryId==null?null:sellerUuid(o.categoryId),name,order:order(o.displayOrder)}
}
export function sellerPage(v=1) {
  if(typeof v!=='number' && typeof v!=='string') throw new SellerError('SELLER_INVALID_PAGE')
  if(!/^[1-9]\d{0,5}$/.test(String(v))) throw new SellerError('SELLER_INVALID_PAGE')
  return Number(v)
}
export function sellerKeyword(v) { return str(v,120,0,true) }
export function sellerLanguage(v='all') {
  const names={all:'all',km:'Khmer',khmer:'Khmer',en:'English',english:'English',zh:'Chinese',chinese:'Chinese',ko:'Korean',korean:'Korean',ja:'Japanese',japanese:'Japanese'}
  if(typeof v!=='string'||!Object.hasOwn(names,v.trim().toLowerCase())) throw new SellerError('SELLER_INVALID_LANGUAGE')
  return names[v.trim().toLowerCase()]
}
export function publicSellerError(e) {
  if(e instanceof SellerError) return {status:e.status,code:e.code}
  const known={SELLER_DISABLED:503,SELLER_OWNER_INVALID:403,SELLER_STORE_NOT_AVAILABLE:404,SELLER_STORE_ALREADY_EXISTS:409,SELLER_STORY_INELIGIBLE:403,SELLER_BOOK_LIMIT:409,SELLER_CATEGORY_LIMIT:409,SELLER_CATEGORY_NOT_OWNED:404,SELLER_PROFILE_INVALID:400,SELLER_BOOK_INVALID:400,SELLER_CATEGORY_INVALID:400,SELLER_CATEGORIES_INVALID:400}
  if(Object.hasOwn(known,e?.message)) return {status:known[e.message],code:e.message}
  if(e?.code==='23505') return {status:409,code:'SELLER_DUPLICATE'}
  return {status:500,code:'SELLER_OPERATION_FAILED'}
}
