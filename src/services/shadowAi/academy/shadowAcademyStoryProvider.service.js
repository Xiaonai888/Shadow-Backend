import { ACADEMY_STORY_LIMITS, normalizeAcademyPublicStory, validAcademyStoryId } from './shadowAcademyStoryInput.js'
import { normalizeAcademyStoryPreferences } from './shadowAcademyRecommendation.js'
import { academyReviewFault, invalidAcademyReview } from './shadowAcademyReviewRpc.js'

const columns='id,title,story_type,story_language,main_genre,relationship_groups,tags,story_status,total_episodes,status,is_adult,is_shadow_exclusive,updated_at'
const relation='shadow_reader_visible_stories_v1'
export function createShadowAcademyStoryProvider({db}={}){
 if(typeof db?.from!=='function'||typeof db?.rpc!=='function')throw new TypeError('Academy story database required')
 async function execute(query){
  let result
  try{result=await query.abortSignal(AbortSignal.timeout(5000))}catch{throw academyReviewFault()}
  if(result?.error||!result||!Object.hasOwn(result,'data'))throw academyReviewFault()
  return result.data
 }
 function base(select){
  return db.from(relation).select(select).eq('status','published').is('deleted_at',null).or('is_adult.is.null,is_adult.eq.false').or('is_shadow_exclusive.is.null,is_shadow_exclusive.eq.false')
 }
 function safeRow(row,free=false,includeDescription=false){
  if(!row||![null,false].includes(row.is_adult)||![null,false].includes(row.is_shadow_exclusive))return null
  const {id,title,story_type,story_language,main_genre,relationship_groups,tags,story_status,total_episodes,status,updated_at,description}=row
  const result={id,title,story_type,story_language,main_genre,relationship_groups,tags,story_status,total_episodes,status,updated_at,is_adult:false,is_shadow_exclusive:false,reader_visible:true,fully_free_verified:free===true}
  if(includeDescription&&typeof description==='string')result.description=description
  return normalizeAcademyPublicStory(result)?result:null
 }
 return Object.freeze({
  async listVisibleStories({preferences,limit=ACADEMY_STORY_LIMITS.candidates}={}){
   const p=normalizeAcademyStoryPreferences(preferences)
   if(!Number.isInteger(limit)||limit<1||limit>ACADEMY_STORY_LIMITS.candidates)throw invalidAcademyReview()
   let verified=null
   if(p.free){
    const rows=await execute(db.rpc('get_genre_quick_story_ids_v1',{p_mode:'fully_free',p_language:p.language,p_story_setting:'',p_story_type:p.type??'',p_story_status:p.completed?'completed':'',p_genre:'',p_relationship_group:'',p_search:'',p_can_view_adult:false,p_cursor_time:null,p_cursor_id:null}))
    if(!Array.isArray(rows)||rows.length>100||rows.some(r=>!validAcademyStoryId(r?.story_id)||typeof r.is_fully_free!=='boolean'))throw academyReviewFault()
    verified=new Set(rows.filter(r=>r.is_fully_free===true).map(r=>r.story_id.toLowerCase()).slice(0,limit))
    if(!verified.size)return []
   }
   let query=base(columns).eq('story_language',p.language).gt('total_episodes',0)
   if(verified)query=query.in('id',[...verified])
   if(p.type)query=query.eq('story_type',p.type)
   if(p.completed)query=query.ilike('story_status','completed')
   if(p.short)query=query.lte('total_episodes',p.maxEpisodes)
   const rows=await execute(query.order('updated_at',{ascending:false}).order('id',{ascending:true}).limit(limit))
   if(!Array.isArray(rows)||rows.length>limit)throw academyReviewFault()
   return rows.filter(r=>!verified||verified.has(String(r?.id??'').toLowerCase())).map(r=>safeRow(r,Boolean(verified))).filter(Boolean)
  },
  async readVisibleStory({storyId}={}){
   if(!validAcademyStoryId(storyId))throw invalidAcademyReview()
   const id=storyId.toLowerCase()
   const row=await execute(base(`${columns},description`).eq('id',id).limit(1).maybeSingle())
   if(row===null)return null
   if(String(row?.id??'').toLowerCase()!==id)throw academyReviewFault()
   return safeRow(row,false,true)
  },
 })
}
