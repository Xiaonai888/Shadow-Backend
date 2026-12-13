import test from 'node:test'
import assert from 'node:assert/strict'
import {inspectSeoEnv} from '../scripts/seo-discovery-env-check.mjs'
import {smokeSeoEdge} from '../scripts/seo-discovery-edge-smoke.mjs'
const id='ab123456-1234-1234-1234-123456789abc'
test('missing config stays missing, flags stay off',()=>{const r=inspectSeoEnv({});assert.ok(r.some(x=>x.result==='MISSING_OR_INVALID'));assert.ok(r.some(x=>x.result==='OFF'))})
test('never output secret contents',()=>{assert.doesNotMatch(JSON.stringify(inspectSeoEnv({SUPABASE_SERVICE_ROLE_KEY:'secret-value',STORY_SEO_R2_SECRET_ACCESS_KEY:'secret-value'})),/secret-value/)})
test('reject shared buckets and unsafe media URL',()=>{const r=inspectSeoEnv({R2_BUCKET_NAME:'shared-bucket',STORY_SEO_R2_BUCKET_NAME:'shared-bucket',CHARACTER_SEO_R2_BUCKET_NAME:'shared-bucket',CHARACTER_MEDIA_R2_BUCKET_NAME:'shared-bucket',R2_PUBLIC_URL:'https://example.com?token=1'});for(const name of ['four distinct bucket names','R2_PUBLIC_URL (public custom origin)'])assert.equal(r.find(x=>x.name===name).result,'MISSING_OR_INVALID')})
test('reject invalid IDs before any request',async()=>{let calls=0;await assert.rejects(smokeSeoEdge({story:'../api',character:id,fetcher:()=>{calls++}}));assert.equal(calls,0)})
test('four bounded requests, no redirects',async()=>{const calls=[];const rows=await smokeSeoEdge({story:id,character:id,fetcher:async(url,opts)=>{calls.push([url,opts.redirect]);return new Response('',{headers:{'Content-Type':url.endsWith('.xml')?'application/xml':'text/html','Cache-Control':'no-store'}})}});assert.equal(calls.length,4);assert.ok(calls.every(([url,r])=>url.startsWith('https://www.shadowerabook.site/')&&r==='manual'));assert.ok(rows.every(r=>r.result==='PASS'))})
test('disabled, noindex and redirect are not successful',async()=>{let n=0;const rows=await smokeSeoEdge({story:id,character:id,fetcher:async()=>{n++;return new Response('',{status:n===1?302:n===2?404:200,headers:{'Content-Type':'text/html','Cache-Control':'no-store','X-Robots-Tag':'noindex'}})}});assert.ok(rows.every(r=>r.result==='FAIL'))})
