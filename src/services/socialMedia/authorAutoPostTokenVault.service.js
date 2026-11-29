import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto'
import {autoPostId,autoPostError} from './authorAutoPostRpc.service.js'

export function authorExternalId(platform,value){
 const pattern=platform==='telegram'?/^-[1-9]\d{0,19}$/:platform==='tiktok'?/^[A-Za-z0-9_-]{1,128}$/:['facebook','instagram','threads'].includes(platform)?/^\d{1,40}$/:null
 return typeof value==='string'&&pattern!==null&&pattern.test(value)
}
function aad(context){
 if(context?.ownerType!=='author'||!authorExternalId(context.platform,context.externalId))throw autoPostError('VAULT_CONTEXT_INVALID')
 const id=autoPostId(context.ownerId)
 return Buffer.from(JSON.stringify(['v1','author',id,context.platform,context.externalId]),'utf8')
}
export function createAuthorAutoPostTokenVault({env=process.env}={}){
 function key(){const raw=env.SOCIAL_MEDIA_TOKEN_KEY;if(typeof raw!=='string'||!/^[a-fA-F0-9]{64}$/.test(raw))throw autoPostError('VAULT_UNAVAILABLE',503);return Buffer.from(raw,'hex')}
 return {
  encrypt(token,context){
   if(typeof token!=='string'||!token.trim()||token.length>16384)throw autoPostError('VAULT_TOKEN_INVALID')
   const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv)
   cipher.setAAD(aad(context));const data=Buffer.concat([cipher.update(token,'utf8'),cipher.final()])
   return ['v1',iv.toString('base64url'),cipher.getAuthTag().toString('base64url'),data.toString('base64url')].join('.')
  },
  decrypt(value,context){
   try{
    if(typeof value!=='string'||value.length>100000)throw new Error()
    const parts=value.split('.')
    if(parts.length!==4||parts[0]!=='v1'||!parts.slice(1).every(v=>/^[A-Za-z0-9_-]+$/.test(v)))throw new Error()
    const [iv,tag,data]=parts.slice(1).map(v=>Buffer.from(v,'base64url'))
    if(iv.length!==12||tag.length!==16||!data.length)throw new Error()
    const cipher=createDecipheriv('aes-256-gcm',key(),iv);cipher.setAAD(aad(context));cipher.setAuthTag(tag)
    return Buffer.concat([cipher.update(data),cipher.final()]).toString('utf8')
   }catch{throw autoPostError('VAULT_DECRYPT_FAILED',503)}
  }
 }
}
