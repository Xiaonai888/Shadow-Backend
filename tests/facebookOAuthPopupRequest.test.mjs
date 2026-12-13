import test from 'node:test'
import assert from 'node:assert/strict'
import * as oauth from '../src/services/socialMedia/facebookOAuth.service.js'
import {readFileSync} from 'node:fs'
const env={SOCIAL_META_APP_ID:'12345',SOCIAL_META_APP_SECRET:'private-fixture-secret',SOCIAL_META_GRAPH_VERSION:'v27.0',SOCIAL_META_LOGIN_CONFIG_ID:'67890',SOCIAL_META_OAUTH_REDIRECT_URI:'https://api.example.com/api/social-oauth/link/facebook'}
const state='s'.repeat(43)
const make=(options={})=>oauth.createFacebookOAuth({env,...options})
const url=(options)=>new URL(make(options).authorizationUrl(state))
test('legacy URL retains exact original parameter contract',()=>{
 const u=url();assert.equal(u.origin,'https://www.facebook.com');assert.equal(u.pathname,'/v27.0/dialog/oauth');assert.deepEqual(Object.fromEntries(u.searchParams),{client_id:'12345',redirect_uri:env.SOCIAL_META_OAUTH_REDIRECT_URI,config_id:'67890',state,response_type:'code',override_default_response_type:'true'})
})
test('invalid state still rejected',()=>assert.throws(()=>make({displayPopup:true}).authorizationUrl('bad'),{code:'SOCIAL_OAUTH_STATE_INVALID'}))
test('invalid callback config still rejected',()=>assert.throws(()=>make({env:{...env,SOCIAL_META_OAUTH_REDIRECT_URI:'http://api.example.com/callback'},displayPopup:true}).authorizationUrl(state),{code:'SOCIAL_OAUTH_META_CONFIG_REQUIRED'}))
test('code exchange and long-lived exchange preserve exact requests',async()=>{
 const calls=[];const f=make({displayPopup:true,fetchImpl:async(u,options)=>{calls.push({u:new URL(u),options});return {ok:true,status:200,json:async()=>({access_token:'fixture-token',expires_in:3600})}}});
 assert.deepEqual(await f.exchangeCode('fixture-code'),{token:'fixture-token',expiresIn:3600});await f.extendUserToken('fixture-token');
 assert.equal(calls[0].u.pathname,'/v27.0/oauth/access_token');assert.deepEqual(Object.fromEntries(calls[0].u.searchParams),{client_id:'12345',client_secret:env.SOCIAL_META_APP_SECRET,redirect_uri:env.SOCIAL_META_OAUTH_REDIRECT_URI,code:'fixture-code'});
 assert.deepEqual(Object.fromEntries(calls[1].u.searchParams),{grant_type:'fb_exchange_token',client_id:'12345',client_secret:env.SOCIAL_META_APP_SECRET,fb_exchange_token:'fixture-token'});
 assert.ok(calls.every(c=>c.options.redirect==='error'));
})
test('popup differs from legacy URL by exactly one parameter',()=>{const u=url({displayPopup:true});assert.equal(u.searchParams.get('display'),'popup');u.searchParams.delete('display');assert.equal(u.href,url().href)})
test('authorization diagnostic exposes allowlisted values only',()=>{
 const u=url({displayPopup:true});u.searchParams.set('access_token','private-token');u.searchParams.set('code','private-code');u.searchParams.set('client_secret','private-secret');
 const d=oauth.facebookOAuthAuthorizationDetails(u.href);assert.deepEqual(d,{graphVersion:'v27.0',display:'popup',responseType:'code',overrideDefaultResponseType:true,hasAppId:true,hasConfigurationId:true,hasState:true,redirectOrigin:'https://api.example.com',redirectPath:'/api/social-oauth/link/facebook'});
 assert.doesNotMatch(JSON.stringify(d),/private-|12345|67890|s{43}|access_token|client_secret/)
})
test('diagnostic rejects foreign URL and never copies arbitrary parameter values',()=>{
 assert.equal(oauth.facebookOAuthAuthorizationDetails('https://evil.example/?state=secret'),null);
 const u=url();u.searchParams.set('display','private-token');u.searchParams.set('response_type','private-code');u.searchParams.set('redirect_uri','https://user:password@evil.example/private?secret=1');const d=oauth.facebookOAuthAuthorizationDetails(u.href);assert.equal(d.display,'other');assert.equal(d.responseType,'other');assert.equal(d.redirectOrigin,null);assert.equal(d.redirectPath,null);assert.doesNotMatch(JSON.stringify(d),/private|password|secret/)
})
test('link adapter alone opts into popup and logs a safe summary after real URL generation',()=>{
 const source=readFileSync(new URL('../src/services/socialMedia/socialOAuthLinkFlow.service.js',import.meta.url),'utf8');
 assert.match(source,/facebook:createFacebookOAuth\(\{env:e,displayPopup:true\}\)/);assert.match(source,/if\(provider==='facebook'&&attemptId\)/);assert.match(source,/facebookOAuthAuthorizationDetails\(authorizationUrl\)/);assert.ok(source.indexOf('facebookOAuthAuthorizationDetails(authorizationUrl)')>source.indexOf("log.run('generate_authorization_url'"));assert.match(source,/SOCIAL_FACEBOOK_AUTHORIZATION_REQUEST/)
})
