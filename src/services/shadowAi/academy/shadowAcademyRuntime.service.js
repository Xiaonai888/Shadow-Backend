import { createShadowAcademySkillEngine } from './shadowAcademySkillEngine.js'
import { understandAcademyMessage } from './shadowAcademyUnderstanding.js'
import { createShadowAcademyKnowledgeStore } from './shadowAcademyKnowledgeStore.service.js'
import { createShadowAcademyRetrieval } from './shadowAcademyRetrieval.service.js'
import { createShadowAcademyKnowledgeAnswer } from './shadowAcademyKnowledgeAnswer.service.js'
import { createShadowAcademyLessonReview } from './shadowAcademyLessonReview.service.js'
import { createShadowAcademyStoryMemoryStore } from './shadowAcademyStoryMemoryStore.service.js'
import { createShadowAcademyStoryIntelligence } from './shadowAcademyStoryIntelligence.service.js'
import { createShadowAcademyLearningQueue } from './shadowAcademyLearningQueue.service.js'
import { createShadowAcademyDailyBatch } from './shadowAcademyDailyBatch.service.js'
import { createShadowAcademyGeminiBatchTeacher } from './shadowAcademyGeminiBatchTeacher.service.js'
import { createAcademySharedGeminiTransport } from './shadowAcademySharedGeminiTransport.service.js'
import { createAcademyResourceGate } from './shadowAcademyResourceGate.js'
import { runAcademyIntelligenceTest } from './shadowAcademyIntelligenceTest.js'
import { createShadowAcademyAdaptiveStore } from './shadowAcademyAdaptiveStore.service.js'
import { applyAcademyPersonality } from './shadowAcademyPersonality.js'

const labels={km:['រឿងដែលត្រូវនឹងចំណូលចិត្ត៖','មិនទាន់រកឃើញរឿងដែលត្រូវនឹងលក្ខខណ្ឌទេ។','មិនទាន់មានសេចក្ដីសង្ខេបដែលបានអនុម័តទេ។'],en:['Stories matching your preferences:','No verified stories match those preferences.','No approved summary is available.'],zh:['符合你偏好的作品：','没有找到符合条件的已核实作品。','暂无经过审核的简介。'],ko:['선호 조건에 맞는 작품:','조건에 맞는 확인된 작품이 없습니다.','승인된 요약이 없습니다.'],ja:['ご希望に合う作品：','条件に合う確認済みの作品はありません。','承認済みの要約はありません。']}
export function createShadowAcademyRuntime({db,listVisibleStories,readVisibleStory,readEvidence,env=process.env,now=Date.now,fetchImpl=globalThis.fetch}={}){
 const knowledgeStore=createShadowAcademyKnowledgeStore({db}),retrieval=createShadowAcademyRetrieval({db}),review=createShadowAcademyLessonReview({db})
 const knowledgeAnswer=createShadowAcademyKnowledgeAnswer({retrieval,knowledgeStore})
 const storyMemory=createShadowAcademyStoryMemoryStore({db,readVisibleStory})
 const story=createShadowAcademyStoryIntelligence({listVisibleStories,readVisibleStory,readApprovedMemory:storyMemory.readApproved})
 const queue=createShadowAcademyLearningQueue({db}),gate=createAcademyResourceGate(),baseEngine=createShadowAcademySkillEngine()
 let httpAttempts=0
 const teacher=createShadowAcademyGeminiBatchTeacher({env,generateStructured:createAcademySharedGeminiTransport({db,env,fetchImpl,onHttpAttempt:()=>{httpAttempts++}})})
 const adaptive=createShadowAcademyAdaptiveStore({db,now})
 const runDailyLearning=createShadowAcademyDailyBatch({queue,teachBatch:input=>{httpAttempts=0;return teacher(input)},readHttpAttempts:()=>httpAttempts,readEvidence:readEvidence??adaptive.readEvidence,env,now})
 async function respondLocal({message,language='km',variant=0,storyLanguage=null,storyId=null}={}){
  const understanding=understandAcademyMessage({message,language})
  const input={message,language,variant}
  let engine=baseEngine
  if(understanding.intent==='greeting'){
   try{engine=createShadowAcademySkillEngine({approvedProfiles:await review.readApprovedProfiles()})}catch{}
  }
  const reply=engine.respond(input)
  if(reply.requires_existing_handler)return reply
  if(['greeting','thanks'].includes(reply.kind)&&understanding.tone==='neutral'){
   try{const {settings}=await adaptive.readPersonality();return applyAcademyPersonality(reply,settings)}catch{return {...reply,personality_status:'unavailable'}}
  }
  if(understanding.intent==='recommendation'&&typeof storyLanguage==='string'&&Object.values(understanding.preferences).some(Boolean)){
   const {short,completed,free}=understanding.preferences
   const result=await story.recommend({language:storyLanguage,short,completed,free})
   return {...reply,text:result.stories.length?labels[language][0]:labels[language][1],stories:result.stories,story_status:result.status}
  }
  if(understanding.intent==='summary'&&storyId!==null){
   const result=await story.summarize({storyId})
   return {...reply,text:result.summary??labels[language][2],story_status:result.status,story_id:result.story_id??null}
  }
  return reply
 }
 return Object.freeze({knowledgeStore,retrieval,review,storyMemory,queue,adaptive,runDailyLearning,resourceStatus:gate.status,
  respond:input=>gate.run(()=>respondLocal(input)),
  previewKnowledge:input=>gate.run(()=>knowledgeAnswer.preview(input)),
  testIntelligence:()=>runAcademyIntelligenceTest(baseEngine),
 })
}
