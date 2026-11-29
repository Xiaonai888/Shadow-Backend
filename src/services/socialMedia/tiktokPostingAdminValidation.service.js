const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const languages=['km','en','zh','ja','ko']
const states=['queued','uploading','processing','awaiting_user','published','failed','needs_review','cancelled']
const fail=code=>{throw Object.assign(new Error(code),{code})}
const baseKeys=['accountId','sourceId','source','language']
function exact(value,keys){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||!keys.every(k=>Object.hasOwn(value,k)))fail('SOCIAL_TIKTOK_ADMIN_INPUT_INVALID')
}
function previewFields(body){
  if(typeof body.accountId!=='string'||!uuid.test(body.accountId)||typeof body.sourceId!=='string'||!uuid.test(body.sourceId)||!['event','promotion'].includes(body.source)||!languages.includes(body.language))fail('SOCIAL_TIKTOK_ADMIN_INPUT_INVALID')
  return {accountId:body.accountId.toLowerCase(),sourceId:body.sourceId.toLowerCase(),source:body.source,language:body.language}
}
export function validateTikTokAdminPreview(body){exact(body,baseKeys);return previewFields(body)}
export function validateTikTokAdminApproval(body){
  exact(body,[...baseKeys,'requestId','sourceRevision','approvedDigest','confirmed'])
  const value=previewFields(body)
  if(body.confirmed!==true||typeof body.requestId!=='string'||!uuid.test(body.requestId)||typeof body.sourceRevision!=='string'||body.sourceRevision.length>64||!Number.isFinite(Date.parse(body.sourceRevision))||typeof body.approvedDigest!=='string'||!(/^[0-9a-f]{64}$/).test(body.approvedDigest))fail('SOCIAL_TIKTOK_EXPLICIT_APPROVAL_REQUIRED')
  return {...value,requestId:body.requestId.toLowerCase(),sourceRevision:body.sourceRevision,approvedDigest:body.approvedDigest,confirmed:true}
}
export function validateTikTokAdminHistory(query={}){
  if(!query||typeof query!=='object'||Array.isArray(query)||Object.keys(query).some(k=>!['source','language','status','days','page'].includes(k)))fail('SOCIAL_TIKTOK_HISTORY_FILTER_INVALID')
  const {source='all',language='all',status='all',days='7',page='1'}=query
  if(!['all','event','promotion'].includes(source)||!['all',...languages].includes(language)||!['all',...states].includes(status)||!['1','7','30'].includes(days)||typeof page!=='string'||!(/^[1-9][0-9]{0,3}$/).test(page)||Number(page)>1000)fail('SOCIAL_TIKTOK_HISTORY_FILTER_INVALID')
  return {source,language,status,days:Number(days),page:Number(page)}
}
