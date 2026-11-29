import {autoPostId,autoPostError} from './authorAutoPostRpc.service.js'
import {createAuthorAutoPostReadService} from './authorAutoPostRead.service.js'
import {createAuthorAutoPostSettingsService} from './authorAutoPostSettings.service.js'
import {createAuthorAutoPostPremiumService} from './authorAutoPostPremium.service.js'
import {createAuthorAutoPostConnections} from './authorAutoPostConnections.service.js'
export function createAuthorAutoPostApi({db,facebookOAuth=null}={}){
 const read=createAuthorAutoPostReadService({db})
 const settings=createAuthorAutoPostSettingsService({db})
 const premium=createAuthorAutoPostPremiumService({db})
 const connections=createAuthorAutoPostConnections({db})
 const user=actor=>autoPostId(actor?.userId,401)
 async function context(actor){
  const userId=user(actor)
  if(typeof actor.sessionBinding!=='string'||!actor.sessionBinding||actor.sessionBinding.length>16384)throw autoPostError('UNAUTHORIZED',401)
  const result=await settings.get(userId)
  if(result.settings?.suspended===true)throw autoPostError('SUSPENDED',403)
  if(result.system?.enabled!==true||!result.system.enabled_platforms?.includes('facebook'))throw autoPostError('DISABLED',403)
  return {userId,authorId:autoPostId(result.author_id,503),sessionBinding:actor.sessionBinding}
 }
 function oauth(){if(!facebookOAuth?.start||!facebookOAuth?.complete)throw autoPostError('FACEBOOK_NOT_AVAILABLE',503);return facebookOAuth}
 return {
  overview:actor=>read.overview(user(actor)),
  stories:(actor,query={})=>read.stories(user(actor),query.page),
  history:(actor,query={})=>read.history(user(actor),query.page,query.filter),
  creditHistory:(actor,query={})=>read.creditHistory(user(actor),query.page,query.kind),
  save:(actor,body={})=>settings.save(user(actor),body.settings,body.expectedRevision),
  async startFacebook(actor){const provider=oauth();return provider.start(await context(actor))},
  async completeFacebook(actor,body={}){const provider=oauth();return provider.complete(await context(actor),{state:body.state,code:body.code})},
  async selectFacebook(actor,body={}){return connections.select(await context(actor),{selectionId:body.selectionId,pageIds:body.pageIds})},
  connectionAction:(actor,connectionId,body={})=>connections.action(user(actor),connectionId,body.action),
  primary:(actor,body={})=>premium.setPrimary(user(actor),body.connectionId),
  purchase:(actor,body={})=>premium.purchase(user(actor),body)
 }
}
