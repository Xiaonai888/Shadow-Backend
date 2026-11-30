import {randomUUID} from 'node:crypto'
import {createShadowAiSafetyObservation} from './shadowAiSafetyObservation.service.js'
import {shadowAiSafetyMonitor} from '../../../routes/adminShadowAiSafety.routes.js'
import {normalizeShadowReplyLanguage} from '../local/shadowLocalReplyLibrary.js'

const observe=createShadowAiSafetyObservation({monitor:shadowAiSafetyMonitor,onError:status=>console.warn('SHADOW_AI_PUBLIC_MONITOR',status)})
export async function observeShadowAiPublicMessage(audience,text,locale){
  if(!['reader','author'].includes(audience)||typeof text!=='string'||!text.trim()||text.length>2000)return
  try{await observe({audience,requestId:randomUUID(),text,language:normalizeShadowReplyLanguage(locale)})}catch{}
}
