import {createHmac,timingSafeEqual} from 'node:crypto';
import {uuid,LibraryError} from './database.js';
import {verifiedMedia} from './mediaPolicy.js';
// Dedicated proof contract: trusted finalizer signs base64url JSON with HMAC-SHA256.
// headObject must read the configured R2 bucket, never a client URL.
export function createUploadProofVerifier({secret,headObject,now=Date.now}={}){
 if(typeof secret!=='string'||! /^[a-f0-9]{64}$/i.test(secret)||typeof headObject!=='function')throw new TypeError('AIC_PROOF_CONFIG');
 const deny=()=>{throw new LibraryError('AIC_INVALID_MEDIA_PROOF',400)};
 return async ({actorId,contentId,proof})=>{
  const actor=uuid(actorId),id=uuid(contentId);
  if(typeof proof!=='string'||proof.length>4096||! /^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/.test(proof))deny();
  const [payload,sig]=proof.split('.');const expected=createHmac('sha256',Buffer.from(secret,'hex')).update(payload).digest();
  if(!timingSafeEqual(expected,Buffer.from(sig,'hex')))deny();
  let p;try{p=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'))}catch{deny()}
  if(!p||p.purpose!=='admin-ai-content-finalized-v1'||!Number.isSafeInteger(p.exp)||p.exp<=now()||p.exp>now()+900000||typeof p.etag!=='string'||!p.etag)deny();
  const media=verifiedMedia({...p,verified:true},actor,id);
  const head=await headObject(media.key);
  if(!head||head.bytes!==media.bytes||head.mime!==media.mime||head.etag!==p.etag)deny();
  return {...media,actorId:actor,contentId:id,verified:true};
 };
}
