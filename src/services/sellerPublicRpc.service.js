import {SellerError,sellerUuid,sellerSlug,sellerPage,sellerLanguage,sellerKeyword,SELLER_PAGE_SIZE} from './sellerPolicy.service.js'
import {sellerPdfStorefrontReady,normalizeSellerPdfOffer} from './sellerPdfOffer.service.js'
const invalid=()=>new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503)
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const text=(x,max)=>typeof x==='string'&&Array.from(x).length<=max&&!x.includes('\0')
const optionalText=x=>x===null||text(x,200)
const url=x=>{if(x===null)return null;try{const u=new URL(x);return typeof x==='string'&&x.length<=2048&&u.protocol==='https:'&&!u.username&&!u.password?x:null}catch{return null}}
const norm=s=>String(s??'').normalize('NFKC').toLocaleLowerCase().replace(/[\u200B-\u200D\u2060\uFEFF]/g,'')
function normalize(data,slug,story,pdfReady){
 if(!object(data)||!object(data.store)||data.store.slug!==slug||!text(data.store.name,50)||!data.store.name.trim()||!text(data.store.bio,250)||!Array.isArray(data.categories)||data.categories.length>10||!Array.isArray(data.items)||data.items.length>(story===null?100:1))throw invalid()
 const store={slug,name:data.store.name,bio:data.store.bio,avatarUrl:url(data.store.avatarUrl)}
 const categories=data.categories.map(c=>{if(!object(c)||!text(c.name,30)||!c.name.trim()||!Number.isInteger(c.displayOrder)||c.displayOrder<0||c.displayOrder>1000000)throw invalid();return {id:sellerUuid(c.id),name:c.name,displayOrder:c.displayOrder}})
 const categoryIds=new Set(categories.map(c=>c.id));if(categoryIds.size!==categories.length)throw invalid()
 const seen=new Set()
 const items=data.items.map(b=>{
  if(!object(b)||!text(b.title,2000)||!b.title.trim()||!text(b.authorName,200)||!b.authorName.trim()||!optionalText(b.storyType)||!optionalText(b.storyLanguage)||!optionalText(b.storyStatus)||!(b.totalEpisodes===null||Number.isSafeInteger(b.totalEpisodes)&&b.totalEpisodes>=0)||!['unspecified','short','long'].includes(b.storyLength)||!Array.isArray(b.categoryIds)||b.categoryIds.length>10)throw invalid()
  const storyId=sellerUuid(b.storyId),ids=b.categoryIds.map(sellerUuid)
  if(seen.has(storyId)||ids.some(id=>!categoryIds.has(id))||new Set(ids).size!==ids.length||story!==null&&storyId!==story)throw invalid();seen.add(storyId)
  const result={storyId,title:b.title,coverUrl:url(b.coverUrl),authorId:sellerUuid(b.authorId),authorName:b.authorName,storyType:b.storyType,storyLanguage:b.storyLanguage,storyStatus:b.storyStatus,totalEpisodes:b.totalEpisodes,storyLength:b.storyLength,categoryIds:ids,pdf:normalizeSellerPdfOffer(b.pdf,pdfReady)}
  if(story!==null){if(!text(b.description,2000))throw invalid();result.description=b.description;result.firstEpisodeId=sellerUuid(b.firstEpisodeId)}
  return result
 })
 if(story!==null&&items.length!==1)throw invalid()
 return {store,categories,items}
}
// Only verified viewer IDs from existing auth middleware. Do not use this as
// an auth adapter. Null viewer means an actual anonymous request, not bad auth.
// One bounded RPC per request; no cache, new network retries or GET writes.
export function createSellerPublicRpc(db,{env=process.env}={}){
 if(typeof db?.rpc!=='function')throw new TypeError('Existing Supabase client required')
 const pdfReady=sellerPdfStorefrontReady(env)
 async function read(viewer,slug,story){
  const rpc=pdfReady?'shadow_seller_public_pdf_server_v1':'shadow_seller_public_server_v1'
  const {data,error}=await db.rpc(rpc,{p_slug:slug,p_viewer:viewer===null?null:sellerUuid(viewer),p_story:story})
  if(error){const known={SELLER_DISABLED:503,SELLER_AUTHOR_POLICY_NOT_READY:503,SELLER_STORE_NOT_AVAILABLE:404,SELLER_BOOK_NOT_FOUND:404,SELLER_FORBIDDEN:403,SELLER_INVALID_SLUG:400};if(Object.hasOwn(known,error.message))throw new SellerError(error.message,known[error.message]);throw new SellerError('SELLER_OPERATION_FAILED',503)}
  try{return normalize(data,slug,story,pdfReady)}catch{throw invalid()}
 }
 return Object.freeze({
  async storefront(viewer,rawSlug,{page=1,category='all',keyword='',language='all'}={}){
   const slug=sellerSlug(rawSlug),p=sellerPage(page),cat=['all','pdf'].includes(category)?category:sellerUuid(category),q=norm(sellerKeyword(keyword)),lang=sellerLanguage(language)
   const {store,categories,items}=await read(viewer,slug,null)
   if(!['all','pdf'].includes(cat)&&!categories.some(c=>c.id===cat))throw new SellerError('SELLER_CATEGORY_NOT_FOUND',404)
   const filtered=items.filter(b=>(cat==='all'||cat==='pdf'&&b.pdf!==null||b.categoryIds.includes(cat))&&(lang==='all'||b.storyLanguage===lang)&&(!q||norm(b.title).includes(q)))
   const start=(p-1)*SELLER_PAGE_SIZE
   return {store,categories,bookCount:items.length,items:filtered.slice(start,start+SELLER_PAGE_SIZE),page:p,pageSize:SELLER_PAGE_SIZE,total:filtered.length,hasNext:start+SELLER_PAGE_SIZE<filtered.length}
  },
  async bookDetail(viewer,rawSlug,rawStory){const slug=sellerSlug(rawSlug),story=sellerUuid(rawStory);const r=await read(viewer,slug,story);return {store:r.store,book:r.items[0]}}
 })
}
