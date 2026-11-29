import {EventAdminError} from './validation.service.js'

export function createEventMultiSocialSettingsOperations(settings){
  if(typeof settings?.list!=='function'||typeof settings?.save!=='function')throw new TypeError('Missing Event social settings')
  function owner(req){
    if(req?.admin?.has_all_permissions!==true)throw new EventAdminError('Owner permission required',403,'EVENT_SOCIAL_PERMISSION_REQUIRED')
  }
  return Object.freeze({
    list(req){owner(req);return settings.list()},
    save(req){owner(req);return settings.save(req.params?.language,req.params?.platform,req.body)}
  })
}
