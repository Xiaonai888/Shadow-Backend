import {SocialOAuthError} from './socialOAuthState.service.js'

const externalId=value=>typeof value==='string'&&/^\d{1,40}$/.test(value)
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const name=value=>typeof value==='string'&&value.trim().length>0&&value.length<=300
const states=new Set(['connected','reauth_required','revoked','disabled'])
const unavailable=()=>new SocialOAuthError('SOCIAL_FACEBOOK_ACCOUNT_DATABASE_FAILED',503)
const invalid=()=>new SocialOAuthError('SOCIAL_FACEBOOK_ACCOUNT_INVALID')
const number=value=>Number.isSafeInteger(value)&&value>=0

export function facebookDirectoryPage(value='1'){
  if(typeof value==='string'&&/^[1-9]\d{0,4}$/.test(value))value=Number(value)
  if(!Number.isSafeInteger(value)||value<1||value>10000)throw new SocialOAuthError('SOCIAL_FACEBOOK_ACCOUNT_PAGE_INVALID')
  return value
}

export function verifiedFacebookProfile(value){
  if(!externalId(value?.id)||!name(value?.name))throw new SocialOAuthError('SOCIAL_FACEBOOK_PROFILE_INVALID',502)
  return {id:value.id,name:value.name.trim()}
}

function listResult(data,page,accounts){
  if(data?.state==='not_found'&&!accounts)throw new SocialOAuthError('SOCIAL_FACEBOOK_ACCOUNT_NOT_FOUND',404)
  if(data?.page!==page||typeof data.hasMore!=='boolean'||!Array.isArray(data.items)||data.items.length>10||(data.hasMore&&data.items.length!==10))throw unavailable()
  const seen=new Set()
  const items=data.items.map(row=>{
    if(!uuid(row?.id)||!externalId(row.external_id)||!name(row.display_name)||!states.has(row.status)||seen.has(row.external_id))throw unavailable()
    seen.add(row.external_id)
    const safe={id:row.id,external_id:row.external_id,display_name:row.display_name.trim(),status:row.status}
    if(accounts){if(!number(row.page_count))throw unavailable();safe.page_count=row.page_count}
    return safe
  })
  return {page,items,hasMore:data.hasMore}
}

export function createFacebookAccountDirectory(db){
  if(typeof db?.rpc!=='function')throw new TypeError('SOCIAL_FACEBOOK_ACCOUNT_DB_REQUIRED')
  async function rpc(method,args){
    let result
    try{result=await db.rpc(method,args)}catch{throw unavailable()}
    if(result?.error||result?.data==null)throw unavailable()
    return result.data
  }
  return Object.freeze({
    async list(page){
      page=facebookDirectoryPage(page)
      return listResult(await rpc('social_facebook_accounts_list_v6',{p_page:page}),page,true)
    },
    async pages(accountId,page){
      if(!uuid(accountId))throw invalid()
      page=facebookDirectoryPage(page)
      return listResult(await rpc('social_facebook_account_pages_list_v6',{p_account_id:accountId.toLowerCase(),p_page:page}),page,false)
    },
    async importRows(profile,rows){
      const identity=verifiedFacebookProfile(profile)
      if(!Array.isArray(rows)||rows.length>200)throw invalid()
      const seen=new Set()
      let pageCount=0
      for(const row of rows){
        if(!['facebook','instagram'].includes(row?.platform)||!externalId(row.external_id)||!name(row.display_name)||typeof row.token_ciphertext!=='string'||row.token_ciphertext.length>100000||!/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(row.token_ciphertext))throw invalid()
        const key=`${row.platform}:${row.external_id}`
        if(seen.has(key))throw invalid()
        seen.add(key)
        if(row.platform==='facebook')pageCount++
      }
      const result=await rpc('social_facebook_import_admin_v6',{p_profile_id:identity.id,p_display_name:identity.name,p_rows:rows.map(row=>({platform:row.platform,external_id:row.external_id,display_name:row.display_name,token_ciphertext:row.token_ciphertext,token_expires_at:row.token_expires_at??null}))})
      if(!number(result.saved)||!number(result.skipped)||result.saved+result.skipped!==rows.length||!uuid(result.profileId)||result.pageCount!==pageCount)throw unavailable()
      return {saved:result.saved,skipped:result.skipped,profileId:result.profileId,pageCount:result.pageCount}
    }
  })
}
