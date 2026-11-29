import {adminAutoPostActor,autoPostBody,autoPostHandler} from './authorAutoPostRouteSupport.js'
export function createAdminAuthorAutoPostSettingsHandlers(service,options={}){
 if(typeof service?.read!=='function'||typeof service?.save!=='function')throw new TypeError('AUTHOR_AUTO_POST_SETTINGS_SERVICE_REQUIRED')
 return {
  read:autoPostHandler(req=>service.read(adminAutoPostActor(req)),options),
  save:autoPostHandler(req=>service.save(adminAutoPostActor(req),autoPostBody(req)),options)
 }
}
