import {createHmac} from 'node:crypto';
import {TOKEN_ISSUER,TOKEN_AUDIENCE,TOKEN_SCOPE,TOKEN_TTL_SECONDS,validLearningSubject} from './learningTokenPolicy.js';
const encode=value=>Buffer.from(JSON.stringify(value),'utf8').toString('base64url');
// Only call after the existing requireUser middleware and author eligibility check.
export function createLearningTokenIssuer({secret,now=Date.now}={}){
  if(typeof secret!=='string'||Buffer.byteLength(secret,'utf8')<32)throw Error('Dedicated learning signing key required');
  return function issue({subject,sessionExpiresAt}){
    const iat=Math.floor(now()/1000);
    if(!validLearningSubject(subject)||!Number.isSafeInteger(iat)||iat<1||!Number.isSafeInteger(sessionExpiresAt)||sessionExpiresAt<=iat)throw Error('Invalid learning identity or expiry');
    const exp=Math.min(iat+TOKEN_TTL_SECONDS,sessionExpiresAt);
    const head=encode({alg:'HS256',typ:'JWT'});
    const payload=encode({iss:TOKEN_ISSUER,aud:TOKEN_AUDIENCE,sub:subject,scope:TOKEN_SCOPE,iat,exp});
    const input=`${head}.${payload}`;
    const token=`${input}.${createHmac('sha256',secret).update(input).digest('base64url')}`;
    return {schema:1,token,expiresAt:exp*1000};
  };
}
