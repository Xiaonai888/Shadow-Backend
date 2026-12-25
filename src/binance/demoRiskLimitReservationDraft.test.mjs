import test from 'node:test';import assert from 'node:assert/strict';import {buildLimitReservationDraft as build} from './demoRiskLimitReservationDraft.mjs';
const i={accountId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',id:'shd_'+'a'.repeat(32),symbol:'BTCUSDT',side:'BUY',quantity:'2'};
const p={symbol:i.symbol,ok:true,researchOnly:true,executionAllowed:false,quantity:'2',entryPrice:'10',stopPrice:'9',takeProfitPrice:'12'};
const b={feeReserve:'1',existingExposure:'5',maxOrder:'21',maxPortfolio:'26'};
test('bounded draft',()=>{const d=build(i,p,b);assert.equal(d.status,'DRAFT_ONLY');assert.equal(d.reservedQuote,'21.0000000000000000');assert.equal(d.executionAllowed,false);});
for(const [name,intent,plan,budget] of [['scope',{...i,side:'SELL'},p,b],['quantity',i,{...p,quantity:'3'},b],['stop',i,{...p,stopPrice:'10'},b],['budget',i,p,{...b,maxPortfolio:'25'}],['fee',i,p,{...b,feeReserve:'-1'}]])test(name,()=>assert.equal(build(intent,plan,budget).status,'DENIED'));
