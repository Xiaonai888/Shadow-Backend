import test from 'node:test'
import assert from 'node:assert/strict'
import {publishFacebookPagePost} from './facebookGraph.service.js'
import {publishFacebookPromotion} from './facebookPromotionPublisher.service.js'

test('single photo auto and direct publisher send identical requests',async()=>{
 const previous={version:process.env.SOCIAL_META_GRAPH_VERSION,secret:process.env.SOCIAL_META_APP_SECRET}
 process.env.SOCIAL_META_GRAPH_VERSION='v24.0';process.env.SOCIAL_META_APP_SECRET='offline-test-secret'
 try{
  const calls=[]
  const fetchImpl=async(url,init)=>{calls.push({url:String(url),method:init.method,headers:init.headers,body:String(init.body)});return {ok:true,status:200,json:async()=>({post_id:'123_456'})}}
  const args={pageId:'123',pageToken:'offline-token',fetchImpl}
  const photoUrl='https://cdn.shadowerabook.site/cover.jpg',message='Update Today\nhttps://www.shadowerabook.site/story/example'
  assert.deepEqual(await publishFacebookPagePost({...args,photoUrl,message}),{postId:'123_456'})
  assert.deepEqual(await publishFacebookPromotion({...args,post:{platform:'facebook',mediaType:'photo',photos:[photoUrl],caption:message}}),{postId:'123_456'})
  assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1])
 }finally{for(const [k,v] of [['SOCIAL_META_GRAPH_VERSION',previous.version],['SOCIAL_META_APP_SECRET',previous.secret]]){if(v===undefined)delete process.env[k];else process.env[k]=v}}
})
