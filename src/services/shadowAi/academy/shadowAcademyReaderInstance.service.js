import { supabase } from '../../../config/supabase.js'
import { shadowAcademyInstance } from './shadowAcademyInstance.service.js'
import { shadowQaInstance } from '../knowledge/shadowQaInstance.service.js'
import { createShadowAcademyReader } from './shadowAcademyReader.service.js'
import { academyReviewFault } from './shadowAcademyReviewRpc.js'

async function isEnabled(){
 const {data,error}=await supabase.from('shadow_ai_settings').select('enabled').eq('id',1).maybeSingle().abortSignal(AbortSignal.timeout(5000))
 if(error)throw academyReviewFault()
 return data?.enabled===true
}
export const shadowAcademyReaderInstance=createShadowAcademyReader({runtime:shadowAcademyInstance.runtime,qaCache:shadowQaInstance.qaCache,isEnabled})
