import {SellerError,sellerUuid,sellerKeyword,sellerLanguage} from './sellerPolicy.service.js'
// Reuse the shared smart search algorithm, not a new global search engine.
// No recommendation feed, PDF URL, episode content or seller/store search.
// All searches are bounded and live: published status, visibility and consent
// must not depend on a stale public response cache. No additional cache process.
const SELECT='id,title,cover_url,author_id,story_type,story_language,story_status,total_episodes,total_views,is_adult,reader_visible_episodes:episodes!inner()'
const SCAN_LIMIT=60, RESULT_LIMIT=20
export function createSellerStorySearch({supabase,getAgeAccess,checkCandidates,loadSearchCore=()=>import('./smartSearchCore.service.js')}={}) {
  return Object.freeze({async search({actor,keyword,language='all',policy,transaction}={}) {
    const userId=sellerUuid(actor), q=sellerKeyword(keyword), lang=sellerLanguage(language)
    if(!q)return {items:[],limit:RESULT_LIMIT,mayHaveMore:false}
    if(policy?.enabled!==true||!['automatic','opt_in'].includes(policy.author_eligibility_mode))throw new SellerError('SELLER_DISABLED',503)
    if(typeof supabase?.from!=='function'||typeof getAgeAccess!=='function'||typeof checkCandidates!=='function')throw new SellerError('SELLER_NOT_READY',503)
    const core=await loadSearchCore()
    const filter=core.makeSmartSearchOrFilter(['title'],q,8)
    if(!filter)return {items:[],limit:RESULT_LIMIT,mayHaveMore:false}
    // getAgeAccess must be the server-side age adapter for the authenticated actor.
    const age=await getAgeAccess(userId)
    const adult=age?.user_id===userId&&age?.can_view_adult_stories===true
    let query=supabase.from('stories').select(SELECT).eq('status','published').is('deleted_at',null)
      .eq('reader_visible_episodes.status','published').is('reader_visible_episodes.deleted_at',null)
      .or(`first_published_at.is.null,first_published_at.lte.${new Date().toISOString()}`,{referencedTable:'reader_visible_episodes'})
    if(!adult)query=query.or('is_adult.is.null,is_adult.eq.false')
    if(lang!=='all')query=query.eq('story_language',lang)
    const {data,error}=await query.or(filter).order('total_views',{ascending:false}).order('id',{ascending:true}).limit(SCAN_LIMIT)
    if(error||!Array.isArray(data)||data.length>SCAN_LIMIT)throw new SellerError('SELLER_SEARCH_UNAVAILABLE',503)
    const seen=new Set(), candidates=[]
    for(const row of data){
      if(!row||typeof row.title!=='string'||(row.is_adult===true&&!adult))continue
      const id=sellerUuid(row.id);if(seen.has(id))continue;seen.add(id);candidates.push({...row,id})
    }
    // Trusted batched decision checks canonical story availability/author consent.
    // Adapter returns only eligible story IDs; absence means denied. No per-story N+1.
    if(candidates.length===0)return {items:[],limit:RESULT_LIMIT,mayHaveMore:data.length===SCAN_LIMIT}
    const eligible=await checkCandidates(transaction,{actor:userId,storyIds:candidates.map(r=>r.id),policy})
    if(!Array.isArray(eligible)||eligible.length>candidates.length)throw new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503)
    const allowed=new Set(eligible.map(sellerUuid))
    const matches=core.rankSmartSearchResults(candidates.filter(r=>allowed.has(r.id)),q,{fields:['title'],minimumScore:1,limit:RESULT_LIMIT+1})
    return {items:matches.slice(0,RESULT_LIMIT).map(r=>({id:r.id,title:r.title,coverUrl:r.cover_url??null,authorId:r.author_id??null,storyType:r.story_type??null,storyLanguage:r.story_language??null,storyStatus:r.story_status??null,totalEpisodes:r.total_episodes??null})),limit:RESULT_LIMIT,mayHaveMore:matches.length>RESULT_LIMIT||data.length===SCAN_LIMIT}
  }})
}
