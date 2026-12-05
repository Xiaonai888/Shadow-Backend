import { SellerError } from './sellerPolicy.service.js'
// Read-only privileged query adapter. No public RPC or access to PDF storage.
// Store has a database-enforced 100-book cap; scan only this bounded catalog
// to apply canonical eligibility/PDF filters before computing pagination.
export function createSellerPublicRepository(query) {
  if (typeof query !== 'function') throw new SellerError('SELLER_NOT_READY',503)
  const read=async(sql,args,max)=>{
    const result=await query(sql,args); const rows=Array.isArray(result)?result:result?.rows
    if(!Array.isArray(rows)||rows.length>max||rows.some(r=>!r||typeof r!=='object'||Array.isArray(r))) throw new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503)
    return rows
  }
  return Object.freeze({
    async store(slug){return (await read(`SELECT st.id,st.slug,st.display_name,st.bio,st.avatar_url,p.author_eligibility_mode FROM public.shadow_seller_stores_v1 st JOIN public.users u ON u.id=st.owner_user_id AND u.is_active IS TRUE CROSS JOIN public.shadow_seller_policy_v1 p WHERE st.slug=$1 AND st.status='active' AND p.id=1 AND p.enabled IS TRUE LIMIT 1`,[slug],1))[0]??null},
    async categories(store){return read(`SELECT c.id,c.name,c.display_order FROM public.shadow_seller_categories_v1 c WHERE c.store_id=$1::uuid ORDER BY c.display_order,c.id LIMIT 10`,[store],10)},
    async books(store,adult,story=null){return read(`SELECT b.story_id,b.story_length,b.promotion_description,b.display_order,s.title,s.cover_url,s.author_id,s.story_type,s.story_language,s.story_status,s.total_episodes,s.is_adult,e.id AS first_episode_id,ARRAY(SELECT m.category_id FROM public.shadow_seller_category_books_v1 m WHERE m.store_id=b.store_id AND m.story_id=b.story_id ORDER BY m.category_id LIMIT 10) AS category_ids FROM public.shadow_seller_books_v1 b JOIN public.stories s ON s.id=b.story_id JOIN LATERAL (SELECT ep.id FROM public.episodes ep WHERE ep.story_id=s.id AND ep.episode_number=1 AND ep.status='published' AND ep.deleted_at IS NULL AND ($2::boolean OR ep.is_adult IS NOT TRUE) AND (ep.first_published_at IS NULL OR ep.first_published_at<=statement_timestamp()) AND (ep.scheduled_at IS NULL OR ep.scheduled_at<=statement_timestamp()) ORDER BY ep.id LIMIT 1) e ON true WHERE b.store_id=$1::uuid AND ($3::uuid IS NULL OR b.story_id=$3::uuid) AND s.status='published' AND s.deleted_at IS NULL AND ($2::boolean OR s.is_adult IS NOT TRUE) ORDER BY b.display_order,b.story_id LIMIT $4`,[store,adult===true,story,story===null?100:1],story===null?100:1)},
  })
}
