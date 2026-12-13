import test from 'node:test'
import assert from 'node:assert/strict'
import {characterSeoConsentArgs as args} from '../src/services/authorCharacterSeoConsentPolicy.service.js'
const time='2026-12-12T11:22:33.123456+00:00'
test('legacy or queued body without explicit consent is a no-op',()=>{
 for(const body of [undefined,{}, {visibility:'public',seo_profile_enabled:true}, {profile_key:'secret'}]) assert.deepEqual(args(body,'update'),{})
})
test('only explicit boolean is accepted',()=>{
 for(const consent of ['true',1,null,{},undefined]) assert.throws(()=>args({seo_profile_consent:consent},'create'),{code:'CHARACTER_SEO_CONSENT_INVALID'})
 assert.throws(()=>args({seo_profile_consent:true},'list'),{code:'CHARACTER_SEO_CONSENT_INVALID'})
})
test('revocation does not require a timestamp or public visibility',()=>{
 assert.deepEqual(args({seo_profile_consent:false,visibility:'private'},'update'),{p_seo_profile_consent:false})
})
test('create opt-in only for public character',()=>{
 assert.deepEqual(args({seo_profile_consent:true,visibility:'public'},'create'),{p_seo_profile_consent:true})
 assert.throws(()=>args({seo_profile_consent:true,visibility:'private'},'create'),{code:'CHARACTER_SEO_CONSENT_INVALID'})
})
test('update opt-in needs exact owner snapshot timestamp; preserves microseconds',()=>{
 assert.deepEqual(args({seo_profile_consent:true,visibility:'public',seo_profile_expected_updated_at:time},'update'),{p_seo_profile_consent:true,p_seo_expected_updated_at:time})
 for(const expected of [undefined,null,'yesterday','2026-12-12','2026-12-12T11:22:33',123]) assert.throws(()=>args({seo_profile_consent:true,visibility:'public',seo_profile_expected_updated_at:expected},'update'),{code:'CHARACTER_SEO_CONSENT_STALE',statusCode:409})
})
