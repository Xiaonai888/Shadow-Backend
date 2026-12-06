import {SellerError,requireSellerReady,sellerSlug,sellerUuid,sellerKeyword,sellerLanguage,sellerPage,SELLER_PAGE_SIZE} from './sellerPolicy.service.js'
import {createSellerPublicRepository} from './sellerPublicRepository.service.js'
// No GET attribution or payment mutations. All data resolved by trusted adapters.
// loadOffers(transaction,{context,storeId,storyIds,mode,viewer}) returns Map
// keyed by eligible story UUID only, with {eligible:true,authorName,pdf:null|
// {productId,priceUsd,authorPageUsername}}. The trusted offer adapter must
// obtain authorPageUsername from the active author_pages row joined via the
// canonical product.author_page_id, never a display name or seller input.
// Must apply existing author consent, visibility, age,
// country/payment availability and canonical story-to-product relation; no title
// matching. Never return storage keys, payment URLs or personalized entitlements.
// Viewer adapter verifies optional session and canonical age access; guests false.
const invalid=()=>new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503)
const notFound=()=>new SellerError('SELLER_STORE_NOT_AVAILABLE',404)
function pdfView(p){
  if(p===null)return null
  if(!p||typeof p.priceUsd!=='string'||! /^(?:0|[1-9]\d{0,9})\.\d{2}$/.test(p.priceUsd)||p.priceUsd==='0.00')throw invalid()
  const productId=sellerUuid(p.productId)
  // No valid canonical Author Page route means no actionable PDF offer.
  // Keep the episode/story available. Never guess a username from the title.
  const authorPageUsername=p.authorPageUsername
  if(typeof authorPageUsername!=='string'||! /^[a-z0-9_][a-z0-9_.-]{0,79}$/.test(authorPageUsername))return null
  return {productId,priceUsd:p.priceUsd,authorPageUsername}
}
function bookView(b,offer,detail=false){
  if(typeof offer.authorName!=='string'||!offer.authorName.trim()||!Array.isArray(b.category_ids)||b.category_ids.length>10)throw invalid()
  return {storyId:b.story_id,title:b.title,coverUrl:b.cover_url,authorId:b.author_id,authorName:offer.authorName,storyType:b.story_type,storyLanguage:b.story_language,storyStatus:b.story_status,totalEpisodes:b.total_episodes,storyLength:b.story_length,categoryIds:b.category_ids,pdf:pdfView(offer.pdf),...(detail?{description:b.promotion_description,firstEpisodeId:sellerUuid(b.first_episode_id)}:{})}
}
const storeView=s=>({slug:s.slug,name:s.display_name,bio:s.bio,avatarUrl:s.avatar_url})
const norm=s=>String(s??'').normalize('NFKC').toLocaleLowerCase().replace(/[\u200B-\u200D\u2060\uFEFF]/g,'')
export function createSellerPublicService({ready=false,withReadTransaction,resolveViewer,loadOffers}={}){
  async function read(context,slug,story,fn){
    requireSellerReady(ready);const name=sellerSlug(slug)
    if([withReadTransaction,resolveViewer,loadOffers].some(f=>typeof f!=='function'))throw new SellerError('SELLER_NOT_READY',503)
    const viewer=await resolveViewer(context)
    if(!viewer||typeof viewer.canViewAdultStories!=='boolean'||!(viewer.userId===null||typeof viewer.userId==='string')||viewer.userId===null&&viewer.canViewAdultStories)throw invalid()
    if(viewer.userId!==null)sellerUuid(viewer.userId)
    return withReadTransaction(async t=>{
      const db=createSellerPublicRepository(t.query);const store=await db.store(name)
      if(!store||!['automatic','opt_in'].includes(store.author_eligibility_mode))throw notFound()
      const rows=(await db.books(store.id,viewer.canViewAdultStories,story)).filter(b=>viewer.canViewAdultStories||b.is_adult===false||b.is_adult===null)
      const offers=rows.length?await loadOffers(t,{context,storeId:store.id,storyIds:rows.map(b=>b.story_id),mode:store.author_eligibility_mode,viewer}):new Map()
      if(!(offers instanceof Map))throw invalid()
      const books=rows.filter(b=>offers.get(b.story_id)?.eligible===true).map(b=>bookView(b,offers.get(b.story_id),story!==null))
      return fn(db,store,books)
    })
  }
  return Object.freeze({
    async storefront(context,slug,{page=1,category='all',keyword='',language='all'}={}){
      const p=sellerPage(page),q=norm(sellerKeyword(keyword)),lang=sellerLanguage(language),cat=['all','pdf'].includes(category)?category:sellerUuid(category)
      return read(context,slug,null,async(db,s,books)=>{
        const categories=(await db.categories(s.id)).map(c=>({id:c.id,name:c.name,displayOrder:c.display_order}))
        if(!['all','pdf'].includes(cat)&&!categories.some(c=>c.id===cat))throw new SellerError('SELLER_CATEGORY_NOT_FOUND',404)
        const filtered=books.filter(b=>(cat==='all'||cat==='pdf'&&b.pdf!==null||b.categoryIds.includes(cat))&&(lang==='all'||b.storyLanguage===lang)&&(!q||norm(b.title).includes(q)))
        const start=(p-1)*SELLER_PAGE_SIZE
        return {store:storeView(s),bookCount:books.length,categories,items:filtered.slice(start,start+SELLER_PAGE_SIZE),page:p,pageSize:SELLER_PAGE_SIZE,total:filtered.length,hasNext:start+SELLER_PAGE_SIZE<filtered.length}
      })
    },
    async bookDetail(context,slug,storyId){return read(context,slug,sellerUuid(storyId),(_db,s,books)=>{if(books.length!==1)throw new SellerError('SELLER_BOOK_NOT_FOUND',404);return {store:storeView(s),book:books[0]}})},
  })
}
