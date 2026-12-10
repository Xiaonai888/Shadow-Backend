import {exact} from './learningSubmitValidation.mjs';
export const TOKEN_ISSUER='shadow-backend';
export const TOKEN_AUDIENCE='shadow-dictionary-learning';
export const TOKEN_SCOPE='dictionary:submit';
export const MAX_TOKEN_TTL_SECONDS=3600;
const enc=new TextEncoder();
function decode(v){if(!/^[A-Za-z0-9_-]+$/u.test(v)||v.length%4===1)throw Error('Invalid token');return Uint8Array.from(atob(v.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));}
function json(v){return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decode(v)));}
async function key(secret,usage,crypto){if(typeof secret!=='string'||enc.encode(secret).length<32)throw Error('Learning secret unavailable');return crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,[usage]);}
// Dedicated signing key only. Never configure the main Shadow JWT_SECRET here.
export function createLearningAuthenticator({signingSecret,scopeSecret,crypto=globalThis.crypto,now=Date.now}={}){
  return async function authenticate(header){
    if(typeof header!=='string'||header.length>8200||!header.startsWith('Bearer '))throw Error('Unauthorized');
    const token=header.slice(7),parts=token.split('.');if(parts.length!==3)throw Error('Unauthorized');
    const [h,p,s]=parts,head=json(h);
    if(!exact(head,['alg','typ'])||head.alg!=='HS256'||head.typ!=='JWT')throw Error('Unauthorized');
    if(signingSecret===scopeSecret)throw Error('Learning keys must be distinct');
    const sig=decode(s);if(sig.length!==32||!await crypto.subtle.verify('HMAC',await key(signingSecret,'verify',crypto),sig,enc.encode(`${h}.${p}`)))throw Error('Unauthorized');
    const c=json(p),t=Math.floor(now()/1000);
    if(!exact(c,['iss','aud','sub','scope','iat','exp'])||c.iss!==TOKEN_ISSUER||c.aud!==TOKEN_AUDIENCE||c.scope!==TOKEN_SCOPE||typeof c.sub!=='string'||!/^[A-Za-z0-9_-]{1,128}$/u.test(c.sub)||!Number.isSafeInteger(c.iat)||!Number.isSafeInteger(c.exp)||c.iat>t+30||c.exp<=t||c.exp<=c.iat||c.exp-c.iat>MAX_TOKEN_TTL_SECONDS)throw Error('Unauthorized');
    const bytes=await crypto.subtle.sign('HMAC',await key(scopeSecret,'sign',crypto),enc.encode(`shadow-dictionary-scope-v1:${c.sub}`));
    return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
  };
}
