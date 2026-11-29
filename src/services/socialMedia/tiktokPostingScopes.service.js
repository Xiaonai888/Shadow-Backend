const allowed = new Set(['user.info.basic','video.upload','video.publish'])
export function normalizeTikTokGrantedScopes(value) {
  if(typeof value !== 'string' || value.length > 1024) throw new Error('SOCIAL_TIKTOK_SCOPE_INVALID')
  const parts = value.split(',').map(x=>x.trim())
  if(!parts.includes('user.info.basic') || parts.some(x=>!allowed.has(x)) || new Set(parts).size!==parts.length) throw new Error('SOCIAL_TIKTOK_SCOPE_INVALID')
  return [...allowed].filter(x=>parts.includes(x)).join(',')
}
export function requestedTikTokScopes(env=process.env) {
  return env.SOCIAL_TIKTOK_DRAFT_UPLOAD_ENABLED==='true' ? 'user.info.basic,video.upload' : 'user.info.basic'
}
export function tikTokPostingCapabilities(scope,env=process.env) {
  const grants=normalizeTikTokGrantedScopes(scope).split(',')
  return Object.freeze({draftUploadAvailable:env.SOCIAL_TIKTOK_DRAFT_UPLOAD_ENABLED==='true'&&grants.includes('video.upload'),directPostScopeGranted:grants.includes('video.publish'),autoPostAvailable:false})
}
