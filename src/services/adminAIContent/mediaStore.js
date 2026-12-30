import {execute,LibraryError,uuid} from './database.js';
export function createMediaStore(db){
 if(typeof db?.rpc!=='function')throw new TypeError('AIC_RPC_REQUIRED');
 return Object.freeze({async attach({actor,id,revision,media}){
 const r=await execute(db.rpc('shadow_aic_attach_media_v1',{p_actor:uuid(actor),p_id:uuid(id),p_revision:revision,p_key:media.key,p_bytes:media.bytes,p_mime:media.mime}));
 if(r?.ok===false)throw new LibraryError('AIC_MEDIA_CONFLICT',409);
 if(r?.ok!==true||r.item?.id!==id||r.item?.revision!==revision+1||r.item?.image_key!==media.key)throw new LibraryError('AIC_DATABASE_UNAVAILABLE');return r.item;
 }});
}
