import {supabase} from '../../../config/supabase.js'
import {shadowQaInstance} from '../knowledge/shadowQaInstance.service.js'
import {shadowLocalInstance} from '../local/shadowLocalInstance.service.js'
import {createShadowLocalPlayground} from '../local/shadowLocalPlayground.service.js'
import {createShadowAdminChatStore} from './shadowAdminChatStore.service.js'
import {createShadowAdminChatReply} from './shadowAdminChatReply.service.js'
import {createShadowAdminChatSend} from './shadowAdminChatSend.service.js'
import {shadowAcademyInstance} from '../academy/shadowAcademyInstance.service.js'
import {createShadowAcademySkillEngine} from '../academy/shadowAcademySkillEngine.js'
import {understandAcademyMessage} from '../academy/shadowAcademyUnderstanding.js'
import {createShadowAdminChatKnowledge} from './shadowAdminChatKnowledge.service.js'
import {shadowAdminLlm} from './shadowAdminLlmInstance.service.js'
import {createShadowAdminHybridReply} from './shadowAdminHybridReply.service.js'
const knowledge=createShadowAdminChatKnowledge({qaCache:shadowQaInstance.qaCache,skillEngine:createShadowAcademySkillEngine(),academyRuntime:shadowAcademyInstance.runtime,understand:understandAcademyMessage})
const localReply=createShadowAdminChatReply({...knowledge,qaTest:input=>shadowQaInstance.management.test(input),simulate:createShadowLocalPlayground({knowledgeStore:shadowLocalInstance.knowledgeStore})})
const reply=createShadowAdminHybridReply({localReply,llm:shadowAdminLlm})
export const shadowAdminChatSend=createShadowAdminChatSend({store:createShadowAdminChatStore({db:supabase}),reply})
