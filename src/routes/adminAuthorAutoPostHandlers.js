import {adminAutoPostActor,autoPostBody,autoPostHandler} from './authorAutoPostRouteSupport.js'

export function createAdminAuthorAutoPostHandlers(api,options={}){
 const wrap=fn=>autoPostHandler(req=>fn(adminAutoPostActor(req),req),options)
 return {
  list:wrap((actor,req)=>api.list(actor,req.query)),
  detail:wrap((actor,req)=>api.detail(actor,req.params.id)),
  history:wrap((actor,req)=>api.history(actor,req.query)),
  purchases:wrap((actor,req)=>api.purchases(actor,req.query)),
  action:wrap((actor,req)=>api.action(actor,req.params.id,autoPostBody(req)))
 }
}
