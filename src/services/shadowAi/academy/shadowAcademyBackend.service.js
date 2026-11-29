import { createShadowAcademyStoryProvider } from './shadowAcademyStoryProvider.service.js'
import { createShadowAcademyRuntime } from './shadowAcademyRuntime.service.js'
import { createShadowAcademyScheduler } from './shadowAcademyScheduler.js'
import { createShadowAcademyAdminManagement } from './shadowAcademyAdminManagement.service.js'
import { createShadowAcademyDocumentUpload } from './shadowAcademyDocumentUpload.service.js'

export function createShadowAcademyBackend({db,createScheduler,extractDocx,extractPdf,readEvidence,env=process.env,now=Date.now,fetchImpl=globalThis.fetch,schedule=setTimeout,cancel=clearTimeout,onError=()=>{}}={}){
 const provider=createShadowAcademyStoryProvider({db})
 const runtime=createShadowAcademyRuntime({db,listVisibleStories:provider.listVisibleStories,readVisibleStory:provider.readVisibleStory,readEvidence,env,now,fetchImpl})
 const scheduler=createShadowAcademyScheduler({runtime,createScheduler,env,now,schedule,cancel,onError})
 const management=createShadowAcademyAdminManagement({runtime,db,scheduler})
 const documents=createShadowAcademyDocumentUpload({knowledgeStore:runtime.knowledgeStore,extractDocx,extractPdf})
 return Object.freeze({runtime,management,documents,storyProvider:provider,start:()=>scheduler.start(),stop:()=>scheduler.stop(),schedulerStatus:()=>scheduler.status()})
}
