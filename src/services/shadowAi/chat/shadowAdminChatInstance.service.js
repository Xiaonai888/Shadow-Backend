import {supabase} from '../../../config/supabase.js'
import {shadowQaInstance} from '../knowledge/shadowQaInstance.service.js'
import {shadowLocalInstance} from '../local/shadowLocalInstance.service.js'
import {createShadowLocalPlayground} from '../local/shadowLocalPlayground.service.js'
import {createShadowAdminChatStore} from './shadowAdminChatStore.service.js'
import {createShadowAdminChatReply} from './shadowAdminChatReply.service.js'
import {createShadowAdminChatSend} from './shadowAdminChatSend.service.js'
export const shadowAdminChatSend=createShadowAdminChatSend({store:createShadowAdminChatStore({db:supabase}),reply:createShadowAdminChatReply({qaTest:input=>shadowQaInstance.management.test(input),simulate:createShadowLocalPlayground({knowledgeStore:shadowLocalInstance.knowledgeStore})})})
