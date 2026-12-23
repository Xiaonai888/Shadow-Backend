import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
export function createAccountVault(keyHex){
 if(!/^[a-fA-F0-9]{64}$/.test(keyHex??''))throw Error('VAULT_KEY_REQUIRED');
 const key=Buffer.from(keyHex,'hex');
 return {seal(id,value){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(id));const data=Buffer.concat([c.update(JSON.stringify(value),'utf8'),c.final()]);return [iv,c.getAuthTag(),data].map(x=>x.toString('base64url')).join('.');},open(id,value){const [iv,tag,data]=value.split('.').map(x=>Buffer.from(x,'base64url'));const d=createDecipheriv('aes-256-gcm',key,iv);d.setAAD(Buffer.from(id));d.setAuthTag(tag);return JSON.parse(Buffer.concat([d.update(data),d.final()]).toString('utf8'));}};
}
