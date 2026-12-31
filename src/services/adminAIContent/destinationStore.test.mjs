import test from 'node:test';import assert from 'node:assert/strict';import {destinationReady,createDestinationStore} from './destinationStore.js';
const row={promotion_language:'km',status:'connected',external_id:'123',display_name:'Page',token_expires_at:null};
test('connected matching page',()=>assert.equal(destinationReady(row,'km',0),true));
test('wrong language',()=>assert.equal(destinationReady(row,'en',0),false));
test('disabled',()=>assert.equal(destinationReady({...row,status:'disabled'},'km',0),false));
test('expired',()=>assert.equal(destinationReady({...row,token_expires_at:'2020-01-01'},'km',Date.now()),false));
test('invalid external id',()=>assert.equal(destinationReady({...row,external_id:'x'},'km',0),false));
test('missing mapping fails closed',async()=>{const q={select:()=>q,match:()=>q,maybeSingle:async()=>({data:null})};await assert.rejects(createDestinationStore({from:()=>q}).resolve('km','LOVE_QUOTE'),{code:'AIC_DESTINATION_NOT_READY'});});
