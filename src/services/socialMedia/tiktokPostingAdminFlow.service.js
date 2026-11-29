import {validateTikTokAdminPreview,validateTikTokAdminApproval,validateTikTokAdminHistory} from './tiktokPostingAdminValidation.service.js'
const fail=code=>{throw Object.assign(new Error(code),{code})}
export function createTikTokPostingAdminFlow({getIntegration,verifyAdmin,wake=()=>{},enabled=()=>false,accessEnabled=()=>false}={}){
  if(![getIntegration,verifyAdmin,wake,enabled,accessEnabled].every(fn=>typeof fn==='function'))throw TypeError('SOCIAL_TIKTOK_ADMIN_DEPENDENCIES')
  function access(req){
    const context=verifyAdmin(req)
    if(!context||typeof context.actorId!=='string'||!context.actorId.trim()||context.actorId.length>128)fail('SOCIAL_TIKTOK_SESSION_INVALID')
    if(!accessEnabled())fail('SOCIAL_TIKTOK_OAUTH_DISABLED')
    return context
  }
  function requireUpload(){if(!enabled())fail('SOCIAL_TIKTOK_DRAFT_DISABLED')}
  return Object.freeze({
    capabilities(req){access(req);return {draftRuntimeEnabled:enabled()===true,autoPostAvailable:false}},
    async preview(req){access(req);requireUpload();const input=validateTikTokAdminPreview(req.body);const service=await getIntegration();requireUpload();return {preview:await service.preview(input)}},
    async approve(req){const {actorId}=access(req);requireUpload();const input=validateTikTokAdminApproval(req.body);const service=await getIntegration();requireUpload();const result=await service.approve(input,{actorId});try{wake()}catch{};return {id:result.id,created:result.created,autoPostAvailable:false}},
    async history(req){access(req);const filters=validateTikTokAdminHistory(req.query);const service=await getIntegration();return service.history(filters)}
  })
}
