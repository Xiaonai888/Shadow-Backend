import { normalizeAcademyPublicStory,validAcademyStoryId } from './shadowAcademyStoryInput.js'
import { validateAcademyStoryMemory } from './shadowAcademyStoryMemory.js'
import { academyReviewFault,invalidAcademyReview,academyReviewAdmin,createAcademyReviewRpc,checkAcademyReviewWrite } from './shadowAcademyReviewRpc.js'

const hash=/^[a-f0-9]{64}$/u
const validHash=v=>typeof v==='string'&&hash.test(v)
const revisionOk=(v,min=0)=>Number.isInteger(v)&&v>=min&&v<=2147483646
function idOf(v){if(!validAcademyStoryId(v))throw invalidAcademyReview();return v.toLowerCase()}
export function createShadowAcademyStoryMemoryStore({db,readVisibleStory}={}){
 if(typeof readVisibleStory!=='function')throw new TypeError('Trusted visible story provider required')
 const rpc=createAcademyReviewRpc(db)
 async function writeResult(name,id,revision,args){
  const result=checkAcademyReviewWrite(await rpc(name,args))
  if(result.story_id!==id||result.revision!==revision+1)throw academyReviewFault()
  return {story_id:id,revision:result.revision}
 }
 return Object.freeze({
  async revision(storyId){
   const result=await rpc('shadow_ai_academy_story_memory_revision_v1',{p_story_id:idOf(storyId)})
   if(!Number.isInteger(result)||result<0||result>2147483647)throw academyReviewFault()
   return result
  },
  async readApproved({storyId,sourceVersion}={}){
   const id=idOf(storyId)
   if(!validHash(sourceVersion))throw invalidAcademyReview()
   const result=await rpc('shadow_ai_academy_story_memory_read_v1',{p_story_id:id,p_source_version:sourceVersion})
   if(result===null)return null
   if(result?.story_id!==id||result.source_version!==sourceVersion||!Number.isInteger(result.revision)||result.revision<1||result.status!=='approved'||result.reviewed_for_reader!==true||result.spoiler_free!==true||result.source_kind!=='public_description')throw academyReviewFault()
   return result
  },
  async publish(adminId,{storyId,sourceVersion,expectedRevision,summary,reviewedForReader,spoilerFree}={}){
   const admin=academyReviewAdmin(adminId),id=idOf(storyId)
   if(!validHash(sourceVersion)||!revisionOk(expectedRevision)||reviewedForReader!==true||spoilerFree!==true)throw invalidAcademyReview()
   const story=normalizeAcademyPublicStory(await readVisibleStory({storyId:id}))
   if(!story||story.id!==id)throw academyReviewFault('SHADOW_AI_ACADEMY_NOT_FOUND',404)
   if(story.source_version!==sourceVersion)throw academyReviewFault('SHADOW_AI_ACADEMY_CONFLICT',409)
   const memory=validateAcademyStoryMemory({story_id:id,source_version:sourceVersion,language:story.language,summary,status:'approved',reviewed_for_reader:true,spoiler_free:true,source_kind:'public_description'},story)
   if(!memory)throw invalidAcademyReview()
   return writeResult('shadow_ai_academy_story_memory_write_v1',id,expectedRevision,{p_story_id:id,p_source_version:sourceVersion,p_language:story.language,p_summary:memory.summary,p_expected_revision:expectedRevision,p_admin_id:admin})
  },
  async revoke(adminId,{storyId,expectedRevision}={}){
   const admin=academyReviewAdmin(adminId),id=idOf(storyId)
   if(!revisionOk(expectedRevision,1))throw invalidAcademyReview()
   return writeResult('shadow_ai_academy_story_memory_revoke_v1',id,expectedRevision,{p_story_id:id,p_expected_revision:expectedRevision,p_admin_id:admin})
  },
 })
}
