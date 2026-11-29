import {SocialOAuthError} from './socialOAuthState.service.js'

const platforms=new Set(['facebook','instagram','threads'])
const languages=new Set(['km','en','zh','ko','ja'])
const statuses=new Set(['disabled','connected','reauth_required','revoked'])
const bots=new Set(['promotion','event'])
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const fail=(code,status=400)=>{throw new SocialOAuthError(code,status)}
const validLanguage=value=>value===null||languages.has(value)
const validDate=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)
function normalizeId(value){if(typeof value!=='string'||!uuid.test(value))fail('SOCIAL_OAUTH_CONNECTION_INVALID');return value.toLowerCase()}
function listInput(query){
  if(!object(query)||Object.keys(query).some(k=>!['platform','language','page'].includes(k)))fail('SOCIAL_LANGUAGE_LIST_INVALID')
  const {platform=null,language='all',page=1}=query
  if((platform!==null&&!platforms.has(platform))||(!languages.has(language)&&!['all','unassigned'].includes(language))||!['number','string'].includes(typeof page)||!(/^[1-9]\d{0,3}$/).test(String(page))||Number(page)>1000)fail('SOCIAL_LANGUAGE_LIST_INVALID')
  return {platform,language,page:Number(page)}
}
function safeRow(row,filter){
  if(!object(row)||typeof row.id!=='string'||!uuid.test(row.id)||!platforms.has(row.platform)||typeof row.external_id!=='string'||!/^\d{1,40}$/.test(row.external_id)||typeof row.display_name!=='string'||!row.display_name.trim()||row.display_name.length>300||!statuses.has(row.status)||!validLanguage(row.promotion_language)||!validDate(row.created_at)||!validDate(row.updated_at)||(row.token_expires_at!==null&&!validDate(row.token_expires_at))||!Array.isArray(row.bots)||row.bots.length>2||row.bots.some(b=>!bots.has(b))||new Set(row.bots).size!==row.bots.length)fail('SOCIAL_LANGUAGE_RESPONSE_INVALID',503)
  if((filter.platform!==null&&filter.platform!==row.platform)||(filter.language==='unassigned'&&row.promotion_language!==null)||(languages.has(filter.language)&&filter.language!==row.promotion_language))fail('SOCIAL_LANGUAGE_RESPONSE_INVALID',503)
  const {id,platform,external_id,display_name,status,token_expires_at,created_at,updated_at,promotion_language}=row
  return {id,platform,external_id,display_name,status,token_expires_at,created_at,updated_at,promotion_language,bots:[...row.bots]}
}
export function createSocialConnectionLanguage(db){
  if(typeof db?.rpc!=='function')throw new TypeError('SOCIAL_LANGUAGE_DB_REQUIRED')
  async function call(name,args){let response;try{response=await db.rpc(name,args)}catch{fail('SOCIAL_LANGUAGE_DATABASE_FAILED',503)}if(response?.error)fail('SOCIAL_LANGUAGE_DATABASE_FAILED',503);return response?.data}
  return {
    async list(query={}){
      const filter=listInput(query)
      const result=await call('social_connection_language_list_v8',{p_platform:filter.platform,p_language:filter.language,p_page:filter.page})
      if(!object(result)||result.page!==filter.page||result.pageSize!==10||typeof result.hasMore!=='boolean'||!Array.isArray(result.items)||result.items.length>10||(result.hasMore&&result.items.length!==10))fail('SOCIAL_LANGUAGE_RESPONSE_INVALID',503)
      const items=result.items.map(row=>safeRow(row,filter))
      if(new Set(items.map(row=>row.id.toLowerCase())).size!==items.length)fail('SOCIAL_LANGUAGE_RESPONSE_INVALID',503)
      return {items,page:result.page,pageSize:10,hasMore:result.hasMore}
    },
    async set(connectionId,input){
      const id=normalizeId(connectionId)
      if(!object(input)||Object.keys(input).length!==2||!Object.hasOwn(input,'language')||!Object.hasOwn(input,'expectedLanguage')||!validLanguage(input.language)||!validLanguage(input.expectedLanguage))fail('SOCIAL_LANGUAGE_MAPPING_INVALID')
      const result=await call('social_connection_language_set_v8',{p_id:id,p_language:input.language,p_expected_language:input.expectedLanguage})
      if(result?.state==='not_found')fail('SOCIAL_OAUTH_CONNECTION_NOT_FOUND',404)
      if(result?.state==='stale')fail('SOCIAL_LANGUAGE_MAPPING_STALE',409)
      if(!['updated','unchanged'].includes(result?.state)||result.language!==input.language||![result.disabledRules,result.cancelledJobs].every(n=>Number.isSafeInteger(n)&&n>=0)||(result.state==='unchanged'&&(result.disabledRules!==0||result.cancelledJobs!==0)))fail('SOCIAL_LANGUAGE_RESPONSE_INVALID',503)
      return {state:result.state,language:result.language,disabledRules:result.disabledRules,cancelledJobs:result.cancelledJobs}
    }
  }
}
