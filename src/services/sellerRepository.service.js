import {SellerError, SELLER_PAGE_SIZE, sellerPage} from './sellerPolicy.service.js'
// These are exact signatures from SQL 06–07. Executor is a privileged,
// server-only transaction adapter, NOT supabase.rpc/service-role EXECUTE.
// query(text, values) returns pg-style {rows} or an array of rows.
// Never pass HTTP-supplied function names or SQL identifiers.
const F=Object.freeze({enabled:'shadow_seller_require_enabled_v1',lock:'shadow_seller_lock_owned_store_v1',create:'shadow_seller_create_store_v1',update:'shadow_seller_update_store_v1',book:'shadow_seller_save_book_v1',removeBook:'shadow_seller_remove_book_v1',category:'shadow_seller_save_category_v1',removeCategory:'shadow_seller_remove_category_v1'})
function one(value,optional=false) {
  const r=Array.isArray(value)?(value.length===1?value[0]:value.length===0&&optional?null:undefined):value
  if(r===null&&optional)return null
  if(!r||typeof r!=='object'||Array.isArray(r))throw new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503)
  return r
}
function rows(value,max) {
  const r=Array.isArray(value)?value:value?.rows
  if(!Array.isArray(r)||r.length>max||r.some(v=>!v||typeof v!=='object'||Array.isArray(v))) throw new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503)
  return r
}
function bool(v) {if(typeof v!=='boolean')throw new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503);return v}
const STORE_COLUMNS='id,owner_user_id,slug,display_name,bio,avatar_url,status,created_at,updated_at'
const BOOK_COLUMNS='b.store_id,b.story_id,b.promotion_description,b.story_length,b.display_order,b.created_at,b.updated_at'
export function createSellerRepository({execute,query}={}) {
  const call=(method,args={})=>{
    if(typeof execute!=='function') throw new SellerError('SELLER_NOT_READY',503)
    return execute(F[method],args)
  }
  const read=async(sql,args,max)=>{
    if(typeof query!=='function') throw new SellerError('SELLER_NOT_READY',503)
    return rows(await query(sql,args),max)
  }
  return Object.freeze({
    async policy() { return one(await call('enabled')) },
    async lock(u,s) {return one(await call('lock',{p_owner:u,p_store:s}))},
    async create(u,p) {return one(await call('create',{p_owner:u,p_slug:p.slug,p_name:p.name,p_bio:p.bio,p_avatar_url:p.avatar}))},
    async update(u,s,p) {return one(await call('update',{p_owner:u,p_store:s,p_name:p.name,p_bio:p.bio,p_avatar_url:p.avatar}))},
    async saveBook(u,s,b,eligible) {if(eligible!==true)throw new SellerError('SELLER_STORY_INELIGIBLE',403);return one(await call('book',{p_owner:u,p_store:s,p_story:b.story,p_description:b.description,p_length:b.length,p_order:b.order,p_categories:b.categories,p_eligible:true}))},
    async removeBook(u,s,b) {return bool(await call('removeBook',{p_owner:u,p_store:s,p_story:b}))},
    async saveCategory(u,s,c) {return one(await call('category',{p_owner:u,p_store:s,p_category:c.category,p_name:c.name,p_order:c.order}))},
    async removeCategory(u,s,c) {return bool(await call('removeCategory',{p_owner:u,p_store:s,p_category:c}))},
    // Owner reads only. No public search for stores; no user rows exposed.
    async ownerStore(u) {return one(await read(`SELECT ${STORE_COLUMNS} FROM public.shadow_seller_stores_v1 WHERE owner_user_id=$1::uuid LIMIT 1`,[u],1),true)},
    async categories(u,s) {return read(`SELECT c.id,c.name,c.display_order FROM public.shadow_seller_categories_v1 c JOIN public.shadow_seller_stores_v1 st ON st.id=c.store_id WHERE st.owner_user_id=$1::uuid AND st.id=$2::uuid AND st.status='active' ORDER BY c.display_order,c.id LIMIT 10`,[u,s],10)},
    async books(u,s,page,category=null) {
      const p=sellerPage(page),size=SELLER_PAGE_SIZE
      const r=await read(`SELECT ${BOOK_COLUMNS},ARRAY(SELECT m.category_id FROM public.shadow_seller_category_books_v1 m WHERE m.store_id=b.store_id AND m.story_id=b.story_id ORDER BY m.category_id LIMIT 10) AS category_ids FROM public.shadow_seller_books_v1 b JOIN public.shadow_seller_stores_v1 st ON st.id=b.store_id WHERE st.owner_user_id=$1::uuid AND st.id=$2::uuid AND st.status='active' AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM public.shadow_seller_category_books_v1 m WHERE m.store_id=b.store_id AND m.story_id=b.story_id AND m.category_id=$3::uuid)) ORDER BY b.display_order,b.story_id LIMIT $4 OFFSET $5`,[u,s,category,size+1,(p-1)*size],size+1)
      return {items:r.slice(0,size),page:p,pageSize:size,hasNext:r.length>size}
    },
    async bookCount(u,s) {const r=one(await read(`SELECT count(b.story_id)::integer AS book_count FROM public.shadow_seller_stores_v1 st LEFT JOIN public.shadow_seller_books_v1 b ON b.store_id=st.id WHERE st.owner_user_id=$1::uuid AND st.id=$2::uuid AND st.status='active' GROUP BY st.id`,[u,s],1),true); if(!r)throw new SellerError('SELLER_STORE_NOT_AVAILABLE',404); const n=r.book_count;if(!Number.isInteger(n)||n<0||n>100)throw new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503);return n},
  })
}
