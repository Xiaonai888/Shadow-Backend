import test from 'node:test';
import assert from 'node:assert/strict';
import {formatMarketVerificationSummary} from './marketVerificationSummary.mjs';
test('blocked remains unverified',()=>{assert.match(formatMarketVerificationSummary({offlineStatus:'PASSED',publicStatus:'BLOCKED'}),/HTTP 451; not verified/);});
test('untrusted values never printed',()=>{const s=formatMarketVerificationSummary({offlineStatus:'secret',publicStatus:'secret'});assert.doesNotMatch(s,/secret/);assert.match(s,/Trading authorization: NONE/);});
