import test from 'node:test'
import assert from 'node:assert/strict'
import {encryptTikTokTokens,decryptTikTokTokens} from '../src/services/socialMedia/tiktokTokenVault.service.js'
const env={SOCIAL_MEDIA_TOKEN_KEY:'ab'.repeat(32),SOCIAL_TIKTOK_CLIENT_KEY:'app-key'}
const data={accessToken:'act.test',refreshToken:'rft.test',expiresAt:'2026-11-29T02:00:00.000Z',refreshExpiresAt:'2027-05-29T00:00:00.000Z',scope:'user.info.basic'}
const id='opaque-account-id'
test('both tokens are encrypted with random IV',()=>{const value=encryptTikTokTokens(id,data,env);assert.ok(!value.includes(data.accessToken));assert.ok(!value.includes(data.refreshToken));assert.notEqual(value,encryptTikTokTokens(id,data,env));assert.deepEqual(decryptTikTokTokens(id,value,env),data)})
test('account and app binding prevents swapping',()=>{const value=encryptTikTokTokens(id,data,env);assert.throws(()=>decryptTikTokTokens('another-id',value,env));assert.throws(()=>decryptTikTokTokens(id,value,{...env,SOCIAL_TIKTOK_CLIENT_KEY:'other-app'}))})
test('wrong key and tampering rejected',()=>{const value=encryptTikTokTokens(id,data,env);assert.throws(()=>decryptTikTokTokens(id,value,{...env,SOCIAL_MEDIA_TOKEN_KEY:'cd'.repeat(32)}));const p=value.split('.');p[3]=(p[3][0]==='A'?'B':'A')+p[3].slice(1);assert.throws(()=>decryptTikTokTokens(id,p.join('.'),env))})
test('malformed token bundle rejected',()=>{assert.throws(()=>encryptTikTokTokens(id,{...data,refreshToken:''},env));assert.throws(()=>encryptTikTokTokens(id,{...data,scope:'video.publish'},env));assert.throws(()=>decryptTikTokTokens(id,'invalid',env))})
