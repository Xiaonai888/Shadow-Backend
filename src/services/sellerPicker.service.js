import {SellerError,sellerUuid,sellerPage,sellerKeyword,publicSellerError} from './sellerPolicy.service.js'
import {sellerPdfStorefrontReady} from './sellerPdfOffer.service.js'

const invalid=()=>new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503)
const reject=()=>{throw new SellerError('SELLER_INVALID_INPUT')}
const modes=['discover','weekly','new','completed','search']
const kinds=['all','novel','manga','chat_story','pdf']
const WEEK=7*86400000
const monday=now=>Math.floor((now+7*3600000+3*86400000)/WEEK)
const safeCover=value=>{
 try{
  const u=new URL(value)
  if(u.protocol==='https:'&&!u.username&&!u.password&&value.length<=2048)return u.href
 }catch{}
 return null
}
function item(row,pdf){
 if(!row||typeof row.title!=='string'||!row.title.trim()||row.title.length>4000||
    typeof row.authorName!=='string'||row.authorName.length>400||
    (row.totalEpisodes!==null&&(!Number.isSafeInteger(row.totalEpisodes)||row.totalEpisodes<0)))throw invalid()
 const label=value=>typeof value==='string'?value.slice(0,200):null
 return {storyId:sellerUuid(row.storyId),title:row.title,coverUrl:safeCover(row.coverUrl),
  authorName:row.authorName,storyType:label(row.storyType),storyStatus:label(row.storyStatus),
  storyLanguage:label(row.storyLanguage),totalEpisodes:row.totalEpisodes,pdf:pdf&&row.pdf===true}
}
function checkCount(n){
 if(!Number.isInteger(n)||n<0||n>100)throw invalid()
 return n
}
export function createSellerPicker(db,{env=process.env,now=Date.now}={}){
 // Cache only the common ordering. Revalidate store ownership, age, availability
 // and exclusions on every request, even if the ranking was already computed.
 let ranking=null
 async function call(name,args){
  const {data,error}=await db.rpc(name,args)
  if(error){
   if(error.message==='SELLER_FORBIDDEN')throw new SellerError('SELLER_FORBIDDEN',403)
   if(error.message==='SELLER_AUTHOR_POLICY_NOT_READY')throw new SellerError(error.message,503)
   const mapped=publicSellerError(error)
   throw new SellerError(mapped.code,mapped.status===500?503:mapped.status)
  }
  return data
 }
 async function weekly(){
  const week=monday(now())
  if(ranking?.week===week)return ranking.promise
  const promise=call('shadow_seller_weekly_ids_v1',{}).then(ids=>{
   if(!Array.isArray(ids)||ids.length>128)throw invalid()
   return ids.map(sellerUuid)
  })
  ranking={week,promise}
  try{return await promise}catch(e){if(ranking?.promise===promise)ranking=null;throw e}
 }
 return {
  async read(user,store,{mode,kind='all',page='1',keyword='',storyId}){
   const p_user=sellerUuid(user),p_store=sellerUuid(store),p_page=sellerPage(page)
   const p_keyword=sellerKeyword(keyword),p_story=storyId===undefined?null:sellerUuid(storyId)
   if(!modes.includes(mode)||!kinds.includes(kind)||p_page>12||
      (mode==='discover'&&(kind!=='all'||p_page!==1))||
      (mode==='search'?(!!p_keyword===!!p_story):!!(p_keyword||p_story)))reject()
   const p_pdf=sellerPdfStorefrontReady(env)
   const p_pool=mode==='discover'||mode==='weekly'?await weekly():[]
   const data=await call('shadow_seller_picker_v1',{p_user,p_store,p_mode:mode,p_kind:kind,p_page,p_keyword,p_story,p_pdf,p_pool})
   if(!Array.isArray(data?.items)||data.items.length>(mode==='discover'?6:p_page===12?1:9)||typeof data.hasNext!=='boolean')throw invalid()
   const items=data.items.map(row=>item(row,p_pdf))
   if(new Set(items.map(b=>b.storyId)).size!==items.length)throw invalid()
   return {items,count:checkCount(data.count),hasNext:mode!=='discover'&&p_page<12&&data.hasNext}
  },
  async add(user,store,ids){
   if(!Array.isArray(ids)||!ids.length||ids.length>100)reject()
   const p_ids=ids.map(sellerUuid)
   if(new Set(p_ids).size!==p_ids.length)reject()
   const data=await call('shadow_seller_add_books_v1',{
    p_user:sellerUuid(user),p_store:sellerUuid(store),p_ids,p_pdf:sellerPdfStorefrontReady(env)
   })
   if(data?.added!==ids.length||data.count<ids.length)throw invalid()
   return {added:data.added,count:checkCount(data.count)}
  }
 }
}
