import {authorAutoPostActor,autoPostBody,autoPostHandler} from './authorAutoPostRouteSupport.js'

export function createAuthorAutoPostHandlers(api,options={}){
 const wrap=fn=>autoPostHandler(req=>fn(authorAutoPostActor(req),req),options)
 return {
  overview:wrap(actor=>api.overview(actor)),
  stories:wrap((actor,req)=>api.stories(actor,req.query)),
  history:wrap((actor,req)=>api.history(actor,req.query)),
  creditHistory:wrap((actor,req)=>api.creditHistory(actor,req.query)),
  save:wrap((actor,req)=>api.save(actor,autoPostBody(req))),
  startFacebook:wrap(actor=>api.startFacebook(actor)),
  completeFacebook:wrap(async(actor,req)=>({selection:await api.completeFacebook(actor,autoPostBody(req))})),
  selectFacebook:wrap((actor,req)=>api.selectFacebook(actor,autoPostBody(req))),
  connectionAction:wrap((actor,req)=>api.connectionAction(actor,req.params.id,autoPostBody(req))),
  primary:wrap((actor,req)=>api.primary(actor,autoPostBody(req))),
  purchase:wrap((actor,req)=>api.purchase(actor,autoPostBody(req)))
 }
}
