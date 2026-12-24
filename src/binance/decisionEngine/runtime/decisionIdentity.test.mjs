import test from 'node:test';
import assert from 'node:assert/strict';
import {decisionIdentity} from './decisionIdentity.mjs';
const scope={accountId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',symbol:'BTCUSDT',interval:'5m',candleCloseMs:299999};
test('same candle and account produce same identity even after policy changes',()=>{assert.equal(decisionIdentity(scope),decisionIdentity({...scope,accountId:scope.accountId.toUpperCase(),strategyVersion:'new'}));});
test('scope changes identity',()=>{assert.notEqual(decisionIdentity(scope),decisionIdentity({...scope,symbol:'ETHUSDT'}));});
test('invalid scope fails closed',()=>{assert.throws(()=>decisionIdentity({...scope,accountId:'bad'}));});
