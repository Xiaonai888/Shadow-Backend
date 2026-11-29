import {supabase} from '../../config/supabase.js'
import {createEventAdmin} from './admin.service.js'
import {createEventMultiSocialSettings} from './multiSocialSettings.service.js'
import {createEventMultiSocialSettingsOperations} from './multiSocialSettingsOperations.service.js'
import {EventAdminError,requireId,requireLanguage} from './validation.service.js'
import {createTelegramEventRuntime} from './runtime.service.js'

const runtime=createTelegramEventRuntime({db:supabase,onError:event=>console.error('TELEGRAM_EVENT_ERROR',JSON.stringify(event))})
export const telegramEventAdmin=runtime.admin
const socialEnabled=()=>runtime.socialEnabled?.()===true
export const telegramEventPlatformAdmin=createEventAdmin(supabase,{publicUrl:process.env.R2_PUBLIC_URL,platformMode:true,publishingEnabled:socialEnabled,wake:runtime.wake})
const settings=createEventMultiSocialSettingsOperations(createEventMultiSocialSettings(supabase))
export const telegramEventSocialSettings=Object.freeze({
  async list(req){return {...await settings.list(req),publishing_enabled:socialEnabled()}},
  async save(req){const result=await settings.save(req);runtime.wake();return {...result,publishing_enabled:socialEnabled()}}
})
export const telegramEventPostNow=async(id,input)=>{
  const eventId=requireId(id),language=requireLanguage(input?.language)
  const event=await telegramEventPlatformAdmin.detail(eventId)
  const content=event.contents.find(row=>row.language===language)
  if(content?.platforms?.some(platform=>platform!=='telegram')&&!socialEnabled())throw new EventAdminError('Social Event publishing is not enabled',409,'EVENT_SOCIAL_DISABLED')
  if(!content?.platforms?.length)throw new EventAdminError('Select a publishing platform',409,'EVENT_SOCIAL_PLATFORM_REQUIRED')
  return runtime.postNow(eventId,input)
}
export const startTelegramEventScheduler=runtime.start
export const wakeTelegramEventScheduler=runtime.wake
export const stopTelegramEventScheduler=runtime.stop
