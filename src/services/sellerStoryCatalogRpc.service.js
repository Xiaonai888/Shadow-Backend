import {SellerError,sellerUuid,sellerBook,sellerKeyword,sellerLanguage,publicSellerError} from './sellerPolicy.service.js'

const invalid=()=>new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503)
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const optionalText=v=>v===null||typeof v==='string'
const integer=v=>Number.isInteger(v)&&v>=0
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))
const resultLimit=20, scanLimit=60

// Reuse the existing Smart Search core (same alias expansion and ranking).
// Only sanitized terms from its existing filter builder reach the fixed RPC.
export function sellerSearchTerms(core,keyword){
 const filter=core.makeSmartSearchOrFilter(['title'],keyword,8)
 if(typeof filter!=='string')throw new SellerError('SELLER_SEARCH_UNAVAILABLE',503)
 if(!filter)return []
 const terms=filter.split(',').map(part=>{
  const match=/^title\.ilike\.\*([\p{L}\p{M}\p{N} ]{1,120})\*$/u.exec(part)
  if(!match||!match[1].trim())throw new SellerError('SELLER_SEARCH_UNAVAILABLE',503)
  return match[1]
 })
 if(terms.length>8)throw new SellerError('SELLER_SEARCH_UNAVAILABLE',503)
 return [...new Set(terms)]
}
function candidate(x){
 if(!object(x)||typeof x.title!=='string'||!x.title.trim()||!optionalText(x.coverUrl)||!optionalText(x.storyType)||!optionalText(x.storyLanguage)||!optionalText(x.storyStatus)||!(x.totalEpisodes===null||integer(x.totalEpisodes)))throw invalid()
 const totalViews=Number(x.totalViews??0)
 if(!Number.isFinite(totalViews)||totalViews<0)throw invalid()
 return {id:sellerUuid(x.id),title:x.title,coverUrl:x.coverUrl,authorId:sellerUuid(x.authorId),storyType:x.storyType,storyLanguage:x.storyLanguage,storyStatus:x.storyStatus,totalEpisodes:x.totalEpisodes,total_views:totalViews}
}
function saved(x,expected){
 if(!object(x)||sellerUuid(x.storyId)!==expected.story||x.description!==expected.description||x.storyLength!==expected.length||x.displayOrder!==expected.order||!Array.isArray(x.categoryIds)||x.categoryIds.length>10||!date(x.updatedAt))throw invalid()
 const categoryIds=x.categoryIds.map(sellerUuid)
 if(new Set(categoryIds).size!==categoryIds.length||categoryIds.length!==expected.categories.length||categoryIds.some(c=>!expected.categories.includes(c)))throw invalid()
 return {storyId:expected.story,description:x.description,storyLength:x.storyLength,displayOrder:x.displayOrder,categoryIds,updatedAt:x.updatedAt}
}
// Service is not mounted here. Actor MUST be supplied by existing requireUser.
// No client consent/age flags, no automatic retries, no arbitrary RPC names.
export function createSellerStoryCatalogRpc(db,{loadSearchCore=()=>import('./smartSearchCore.service.js')}={}){
 if(typeof db?.rpc!=='function'||typeof loadSearchCore!=='function')throw new TypeError('Existing database and search core required')
 async function call(action,user,store,payload){
  const {data,error}=await db.rpc('shadow_seller_story_catalog_server_v1',{p_action:action,p_user:sellerUuid(user),p_store:sellerUuid(store),p_payload:payload})
  if(error){
   if(error.message==='SELLER_AUTHOR_POLICY_NOT_READY')throw new SellerError(error.message,503)
   if(error.message==='SELLER_FORBIDDEN')throw new SellerError(error.message,403)
   if(error.message==='SELLER_INVALID_INPUT'||error.code==='22P02'||error.code==='22003')throw new SellerError('SELLER_INVALID_INPUT',400)
   const mapped=publicSellerError(error);throw new SellerError(mapped.code,mapped.status===500?503:mapped.status)
  }
  return data
 }
 return Object.freeze({
  async searchBooks(user,store,{keyword='',language='all'}={}){
   const actor=sellerUuid(user),id=sellerUuid(store),q=sellerKeyword(keyword),lang=sellerLanguage(language)
   const core=await loadSearchCore()
   if(typeof core?.makeSmartSearchOrFilter!=='function'||typeof core?.rankSmartSearchResults!=='function')throw new SellerError('SELLER_SEARCH_UNAVAILABLE',503)
   const terms=sellerSearchTerms(core,q)
   const raw=await call('search',actor,id,{terms,language:lang})
   try{
    if(!object(raw)||!Array.isArray(raw.items)||raw.items.length>scanLimit||typeof raw.scanLimitReached!=='boolean'||(!terms.length&&(raw.items.length||raw.scanLimitReached)))throw invalid()
    const rows=raw.items.map(candidate)
    if(new Set(rows.map(r=>r.id)).size!==rows.length)throw invalid()
    const ranked=core.rankSmartSearchResults(rows,q,{fields:['title'],minimumScore:1,limit:resultLimit+1})
    if(!Array.isArray(ranked)||ranked.length>resultLimit+1||ranked.some(r=>!rows.includes(r)))throw invalid()
    return {items:ranked.slice(0,resultLimit).map(({total_views,...row})=>row),limit:resultLimit,mayHaveMore:raw.scanLimitReached||ranked.length>resultLimit}
   }catch{throw invalid()}
  },
  async saveBook(user,store,input){
   const b=sellerBook(input)
   const raw=await call('save_book',user,store,{storyId:b.story,description:b.description,storyLength:b.length,displayOrder:b.order,categoryIds:b.categories})
   try{return saved(raw,b)}catch{throw invalid()}
  },
 })
}
