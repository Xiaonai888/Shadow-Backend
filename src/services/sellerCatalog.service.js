import {SellerError,requireSellerReady,sellerActor,sellerUuid,sellerProfile,sellerBook,sellerCategory,sellerPage,sellerKeyword,sellerLanguage} from './sellerPolicy.service.js'
import {createSellerRepository} from './sellerRepository.service.js'
// Unmounted owner service. Only trusted adapters may be supplied at startup.
// withTransaction(fn) must provide {execute,query} in one transaction and rollback
// on error. Auth validates actual active account; media check proves Cloudflare
// ownership without fetching client-provided URLs. No payment or wallet calls.
// checkStoryEligibility must verify canonical story availability, consent, and
// locks/consistency with the save transaction; never trust a client boolean.
function storeView(s){return s===null?null:{id:s.id,slug:s.slug,name:s.display_name,bio:s.bio,avatarUrl:s.avatar_url,status:s.status,createdAt:s.created_at,updatedAt:s.updated_at}}
function bookView(b){return {storyId:b.story_id,description:b.promotion_description,storyLength:b.story_length,displayOrder:b.display_order,categoryIds:b.category_ids??[],updatedAt:b.updated_at}}
function categoryView(c){return {id:c.id,name:c.name,displayOrder:c.display_order}}
export function createSellerCatalogService({ready=false,authenticate,withTransaction,verifyAvatar,checkStoryEligibility,storySearch}={}) {
  const auth=async context=>{requireSellerReady(ready);return sellerActor(authenticate,context)}
  const tx=fn=>{if(typeof withTransaction!=='function')throw new SellerError('SELLER_NOT_READY',503);return withTransaction(t=>fn(createSellerRepository(t),t))}
  const avatar=async(t,user,url)=>{
    if(url===null)return
    if(typeof verifyAvatar!=='function')throw new SellerError('SELLER_NOT_READY',503)
    if(await verifyAvatar(t,{userId:user,url})!==true)throw new SellerError('SELLER_AVATAR_NOT_OWNED',403)
  }
  const owned=async(db,user,id)=>{const s=await db.lock(user,id);if(s.id!==id||s.owner_user_id!==user||s.status!=='active')throw new SellerError('SELLER_STORE_NOT_AVAILABLE',404);return s}
  return Object.freeze({
    async overview(context){const u=await auth(context);return tx(async db=>{const p=await db.policy();const s=await db.ownerStore(u);return {store:storeView(s),bookLimit:p.book_limit,categoryLimit:p.category_limit,bookCount:s?.status==='active'?await db.bookCount(u,s.id):null}})},
    async createStore(context,input){const u=await auth(context),p=sellerProfile(input,{create:true});return tx(async(db,t)=>{await db.policy();await avatar(t,u,p.avatar);return storeView(await db.create(u,p))})},
    async updateStore(context,storeId,input){const u=await auth(context),s=sellerUuid(storeId),p=sellerProfile(input);return tx(async(db,t)=>{await owned(db,u,s);await avatar(t,u,p.avatar);return storeView(await db.update(u,s,p))})},
    async listBooks(context,storeId,{page=1,categoryId=null}={}){const u=await auth(context),s=sellerUuid(storeId),p=sellerPage(page),c=categoryId===null?null:sellerUuid(categoryId);return tx(async db=>{await owned(db,u,s);const r=await db.books(u,s,p,c);return {...r,items:r.items.map(bookView)}})},
    async listCategories(context,storeId){const u=await auth(context),s=sellerUuid(storeId);return tx(async db=>{await owned(db,u,s);return (await db.categories(u,s)).map(categoryView)})},
    async searchBooks(context,storeId,{keyword='',language='all'}={}){const u=await auth(context),s=sellerUuid(storeId),q=sellerKeyword(keyword),l=sellerLanguage(language);return tx(async(db,t)=>{const p=await db.policy();await owned(db,u,s);if(typeof storySearch?.search!=='function')throw new SellerError('SELLER_NOT_READY',503);return storySearch.search({actor:u,keyword:q,language:l,policy:p,transaction:t})})},
    async saveBook(context,storeId,input){const u=await auth(context),s=sellerUuid(storeId),b=sellerBook(input);return tx(async(db,t)=>{const policy=await db.policy();await owned(db,u,s);if(typeof checkStoryEligibility!=='function')throw new SellerError('SELLER_NOT_READY',503);if(!['automatic','opt_in'].includes(policy.author_eligibility_mode)||await checkStoryEligibility(t,{actor:u,storyId:b.story,storeId:s,policy})!==true)throw new SellerError('SELLER_STORY_INELIGIBLE',403);const row=await db.saveBook(u,s,b,true);return bookView({...row,category_ids:b.categories})})},
    async removeBook(context,storeId,storyId){const u=await auth(context),s=sellerUuid(storeId),b=sellerUuid(storyId);return tx(async db=>{await owned(db,u,s);return {removed:await db.removeBook(u,s,b)}})},
    async saveCategory(context,storeId,input){const u=await auth(context),s=sellerUuid(storeId),c=sellerCategory(input);return tx(async db=>{await owned(db,u,s);return categoryView(await db.saveCategory(u,s,c))})},
    async removeCategory(context,storeId,categoryId){const u=await auth(context),s=sellerUuid(storeId),c=sellerUuid(categoryId);return tx(async db=>{await owned(db,u,s);return {removed:await db.removeCategory(u,s,c)}})},
  })
}
