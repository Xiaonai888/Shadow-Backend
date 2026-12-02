import {supabase} from '../../../config/supabase.js'
import {shadowQaInstance} from '../knowledge/shadowQaInstance.service.js'
import {createAdminLlmTransport} from './shadowAdminLlmTransport.service.js'
import {createShadowAdminLlm} from './shadowAdminLlm.service.js'
export const shadowAdminLlm=createShadowAdminLlm({
  generate:createAdminLlmTransport({db:supabase}),
  readPublished:()=>shadowQaInstance.management.read()
})
