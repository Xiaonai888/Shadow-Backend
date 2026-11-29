import {createCipheriv,createDecipheriv,hkdfSync,randomBytes} from 'node:crypto'
import {validTikTokOpenId,validTikTokToken} from './tiktokOAuthTransport.service.js'
import {normalizeTikTokGrantedScopes} from './tiktokPostingScopes.service.js'
function context(externalId,env){
  const clientKey=env.SOCIAL_TIKTOK_CLIENT_KEY,master=env.SOCIAL_MEDIA_TOKEN_KEY
  if(typeof master!=='string'||!/^[a-fA-F0-9]{64}$/.test(master))throw new Error('SOCIAL_MEDIA_KEY_INVALID')
  if(!validTikTokOpenId(externalId)||typeof clientKey!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(clientKey))throw new Error('SOCIAL_TIKTOK_VAULT_CONTEXT_INVALID')
  return {key:Buffer.from(hkdfSync('sha256',Buffer.from(master,'hex'),Buffer.from('shadow-social-tiktok-v1'),Buffer.from('admin:shadow'),32)),aad:Buffer.from(JSON.stringify(['tiktok-v1','admin','shadow',clientKey,externalId]))}
}
function validated(data){
  const date=v=>typeof v==='string'&&v.length<=40&&Number.isFinite(Date.parse(v))
  if(!validTikTokToken(data?.accessToken)||!validTikTokToken(data.refreshToken)||!date(data.expiresAt)||!date(data.refreshExpiresAt))throw new Error('SOCIAL_TIKTOK_VAULT_TOKEN_INVALID')
  let scope
  try{scope=normalizeTikTokGrantedScopes(data.scope)}catch{throw new Error('SOCIAL_TIKTOK_VAULT_TOKEN_INVALID')}
  return {accessToken:data.accessToken,refreshToken:data.refreshToken,expiresAt:data.expiresAt,refreshExpiresAt:data.refreshExpiresAt,scope}
}
export function encryptTikTokTokens(externalId,data,env=process.env){
  const {key,aad}=context(externalId,env),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv)
  cipher.setAAD(aad)
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(validated(data)),'utf8'),cipher.final()])
  return ['tt1',iv.toString('base64url'),cipher.getAuthTag().toString('base64url'),ciphertext.toString('base64url')].join('.')
}
export function decryptTikTokTokens(externalId,value,env=process.env){
  const {key,aad}=context(externalId,env)
  try{
    if(typeof value!=='string'||value.length>65536)throw new Error()
    const parts=value.split('.')
    if(parts.length!==4||parts[0]!=='tt1'||!parts.slice(1).every(v=>/^[A-Za-z0-9_-]+$/.test(v)))throw new Error()
    const [iv,tag,ciphertext]=parts.slice(1).map(v=>Buffer.from(v,'base64url'))
    if(iv.length!==12||tag.length!==16||!ciphertext.length)throw new Error()
    const cipher=createDecipheriv('aes-256-gcm',key,iv);cipher.setAAD(aad);cipher.setAuthTag(tag)
    return validated(JSON.parse(Buffer.concat([cipher.update(ciphertext),cipher.final()]).toString('utf8')))
  }catch{throw new Error('SOCIAL_TIKTOK_VAULT_DECRYPT_FAILED')}
}
