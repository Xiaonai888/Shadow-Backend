import {execute,uuid,LibraryError} from './database.js';
import {LANGUAGES} from './model.js';
export function createFacebookCredentials({db,decryptToken,clock=Date.now}={}){
 if(typeof db?.from!=='function'||typeof decryptToken!=='function')throw new TypeError('AIC_CREDENTIAL_DEPENDENCIES');
 return async job=>{
  const fail=()=>{throw new LibraryError('AIC_CREDENTIALS',409)};
  if(!LANGUAGES.includes(job?.language))fail();
  const id=uuid(job.connection_id);
  const row=await execute(db.from('social_media_connections').select('id,external_id,token_ciphertext,token_expires_at,status,promotion_language').eq('id',id).eq('owner_type','admin').eq('owner_id','shadow').eq('platform','facebook').eq('promotion_language',job.language).maybeSingle());
  if(!row||row.id!==id||row.promotion_language!==job.language||row.status!=='connected'||!/^\d{1,40}$/.test(row.external_id||'')||!(row.token_expires_at===null||Date.parse(row.token_expires_at)>clock()))fail();
  let token;try{token=await decryptToken(row.token_ciphertext,{ownerType:'admin',ownerId:'shadow',platform:'facebook',externalId:row.external_id})}catch{fail()}
  if(typeof token!=='string'||!token.trim())fail();
  return {connectionId:id,language:job.language,externalId:row.external_id,token};
 };
}
