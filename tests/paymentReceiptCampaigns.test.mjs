import test from 'node:test'
import assert from 'node:assert/strict'
import {createReceiptCampaigns} from '../src/services/payment-receipt/receiptCampaigns.service.js'
const A='11111111-1111-1111-1111-111111111111',B='22222222-2222-2222-2222-222222222222',C='33333333-3333-3333-3333-333333333333'
const NOW=Date.parse('2026-12-03T00:00:00Z'), row={id:C,title:'Book',close_at:'2026-12-04T00:00:00Z'}
function fixture({rows=[row],deny,stockError,dbError}={}){const calls=[];const q={};for(const name of ['select','eq','not','lte','gt','order','range'])q[name]=(...args)=>{calls.push([name,...args]);return q};q.abortSignal=async()=>({data:rows,error:dbError});const db={from:name=>{calls.push(['from',name]);return q}};const access={chat:async()=>{if(deny)throw deny;return B},available:async()=>{if(stockError)throw stockError;return {}}};return {calls,list:createReceiptCampaigns({db,access,now:()=>NOW})}}
const request={readerId:A,conversationId:B}
test('active campaign shown without AI dependency',async()=>{const f=fixture();assert.deepEqual((await f.list(request)).campaigns,[row]);assert.ok(f.calls.some(c=>c[0]==='eq'&&c[1]==='author_page_id'&&c[2]===B))})
test('no campaigns hides icon',async()=>assert.deepEqual((await fixture({rows:[]}).list(request)).campaigns,[]))
test('out of stock omitted',async()=>assert.deepEqual((await fixture({stockError:{code:'RECEIPT_CAMPAIGN_UNAVAILABLE'}}).list(request)).campaigns,[]))
test('closed campaign omitted',async()=>assert.deepEqual((await fixture({rows:[{...row,close_at:'2026-12-02T00:00:00Z'}]}).list(request)).campaigns,[]))
test('unauthorized chat fails',async()=>assert.rejects(fixture({deny:new Error('denied')}).list(request),/denied/))
test('stock service failure not silently verified',async()=>assert.rejects(fixture({stockError:new Error('stock error')}).list(request),/stock error/))
test('database error fails closed',async()=>assert.rejects(fixture({dbError:{code:'test'}}).list(request),/RECEIPT_ACCESS_UNAVAILABLE/))
test('invalid offset rejected',async()=>assert.rejects(fixture().list({...request,offset:1}),/RECEIPT_INVALID_ID/))
test('pagination bounded',async()=>{const f=fixture({rows:Array(11).fill(row)});const r=await f.list(request);assert.equal(r.campaigns.length,10);assert.equal(r.next_offset,10)})
