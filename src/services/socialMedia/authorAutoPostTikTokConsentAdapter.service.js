export function createAuthorAutoPostTikTokConsentAdapter(consent){
 if(typeof consent?.stage!=='function')throw new TypeError('AUTHOR_AUTO_POST_TIKTOK_CONSENT_REQUIRED')
 return async function publish({group,target,post}){
  try{await consent.stage({group,target,post})}catch(e){
   if(e?.definite===true)throw e
   throw Object.assign(new Error('AUTHOR_AUTO_POST_TIKTOK_STAGE_UNKNOWN'),{code:'AUTHOR_AUTO_POST_TIKTOK_STAGE_UNKNOWN'})
  }
  throw Object.assign(new Error('AUTHOR_AUTO_POST_TIKTOK_AWAITING_CONSENT'),{code:'AUTHOR_AUTO_POST_TIKTOK_AWAITING_CONSENT',definite:false})
 }
}
