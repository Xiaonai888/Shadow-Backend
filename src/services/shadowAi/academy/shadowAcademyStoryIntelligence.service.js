import { ACADEMY_STORY_LIMITS, normalizeAcademyPublicStory, validAcademyStoryId } from './shadowAcademyStoryInput.js'
import { normalizeAcademyStoryPreferences,recommendAcademyStories } from './shadowAcademyRecommendation.js'
import { validateAcademyStoryMemory } from './shadowAcademyStoryMemory.js'

const base=()=>({scope:'general_intelligence',external_requests:0,reader_fallback_enabled:false})
export function createShadowAcademyStoryIntelligence({listVisibleStories,readVisibleStory,readApprovedMemory}={}){
 if([listVisibleStories,readVisibleStory,readApprovedMemory].some(fn=>typeof fn!=='function'))throw new TypeError('Trusted story providers required')
 return Object.freeze({
  async recommend(preferences){
   const p=normalizeAcademyStoryPreferences(preferences)
   const rows=await listVisibleStories({preferences:p,limit:ACADEMY_STORY_LIMITS.candidates})
   const stories=recommendAcademyStories(rows,p)
   return {...base(),status:stories.length?'matches':'no_verified_matches',stories}
  },
  async summarize({storyId}={}){
   if(!validAcademyStoryId(storyId))throw new TypeError('Invalid story ID')
   const id=storyId.toLowerCase(),story=normalizeAcademyPublicStory(await readVisibleStory({storyId:id}))
   if(!story||story.id!==id)return {...base(),status:'not_available',summary:null}
   if(!story.description)return {...base(),status:'summary_unavailable',summary:null}
   const raw=await readApprovedMemory({storyId:id,sourceVersion:story.source_version})
   const memory=validateAcademyStoryMemory(raw,story)
   if(!memory)return {...base(),status:'summary_unavailable',story_id:id,summary:null}
   const latest=normalizeAcademyPublicStory(await readVisibleStory({storyId:id}))
   if(!latest||latest.id!==id||latest.source_version!==story.source_version)return {...base(),status:'summary_unavailable',summary:null}
   return {...base(),status:'summary_available',story_id:id,title:latest.title,language:latest.language,summary:memory.summary,source_version:memory.source_version,source_kind:memory.source_kind,spoiler_free_reviewed:true}
  },
 })
}
