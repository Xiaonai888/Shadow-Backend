import test from 'node:test'
import assert from 'node:assert/strict'
import {createHmac} from 'node:crypto'
import {createFacebookProfileLookup} from '../services/socialMedia/facebookProfile.service.js'

const token='sample-user-token',secret='sample-app-secret'
const getConfig=()=>({version:'v24.0',secret})
const ok=data=>({ok:true,json:async()=>data})
test('profile identity comes from Graph me with bearer token and proof',async()=>{
  const lookup=createFacebookProfileLookup({getConfig,fetchImpl:async(url,opts)=>{
    assert.equal(url.origin,'https://graph.facebook.com')
    assert.equal(url.pathname,'/v24.0/me')
    assert.equal(url.searchParams.get('fields'),'id,name')
    assert.equal(url.searchParams.get('appsecret_proof'),createHmac('sha256',secret).update(token).digest('hex'))
    assert.equal(url.href.includes(token),false)
    assert.equal(opts.headers.Authorization,`Bearer ${token}`)
    assert.equal(opts.redirect,'error')
    return ok({id:'123456',name:' Profile ',access_token:token})
  }})
  assert.deepEqual(await lookup(token),{id:'123456',name:'Profile'})
})
test('invalid token does not call Graph',async()=>{
  const lookup=createFacebookProfileLookup({getConfig,fetchImpl:()=>assert.fail('unexpected request')})
  for(const invalid of ['',null,'bad token'])await assert.rejects(lookup(invalid),{code:'SOCIAL_OAUTH_TOKEN_INVALID'})
})
test('invalid configuration does not call Graph',async()=>{
  const lookup=createFacebookProfileLookup({getConfig:()=>({version:'invalid',secret}),fetchImpl:()=>assert.fail('unexpected request')})
  await assert.rejects(lookup(token),{code:'SOCIAL_OAUTH_META_CONFIG_REQUIRED'})
})
test('network failure does not expose secrets',async()=>{
  const lookup=createFacebookProfileLookup({getConfig,fetchImpl:async()=>{throw new Error(token+secret)}})
  await assert.rejects(lookup(token),e=>e.code==='SOCIAL_FACEBOOK_PROFILE_UNAVAILABLE'&&!e.message.includes(token)&&!e.message.includes(secret))
})
test('Graph error is sanitized',async()=>{
  const lookup=createFacebookProfileLookup({getConfig,fetchImpl:async()=>({ok:false,json:async()=>({error:{message:token}})})})
  await assert.rejects(lookup(token),e=>e.code==='SOCIAL_FACEBOOK_PROFILE_REJECTED'&&!e.message.includes(token))
})
test('invalid profile is rejected',async()=>{
  const lookup=createFacebookProfileLookup({getConfig,fetchImpl:async()=>ok({id:'not-a-meta-id',name:'Profile'})})
  await assert.rejects(lookup(token),{code:'SOCIAL_FACEBOOK_PROFILE_INVALID'})
})
