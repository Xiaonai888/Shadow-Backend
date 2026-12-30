import {uuid,LibraryError} from './database.js';
const fail=()=>{throw new LibraryError('AIC_INVALID_MEDIA',400)};
export function mediaInput(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['id','expectedRevision','proof'].includes(k)))fail();
 const id=uuid(input.id),revision=input.expectedRevision,proof=input.proof;
 if(!Number.isInteger(revision)||revision<1||revision>=2147483647||typeof proof!=='string'||proof.length<16||proof.length>4096)fail();
 return {id,revision,proof};
}
export function verifiedMedia(value,actor,id){
 if(!value||value.actorId!==actor||value.contentId!==id||value.verified!==true||typeof value.key!=='string'||!/^admin-ai-content\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/.test(value.key)||!value.key.startsWith(`admin-ai-content/${actor}/`)||!Number.isSafeInteger(value.bytes)||value.bytes<1||value.bytes>10485760)fail();
 const ext=value.key.split('.').at(-1);if(value.mime!==({jpg:'image/jpeg',png:'image/png',webp:'image/webp'})[ext])fail();
 return {key:value.key,bytes:value.bytes,mime:value.mime};
}
