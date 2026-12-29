import test from 'node:test';
import assert from 'node:assert/strict';
import {metaDiagnosticReason} from './promotionDiagnosticsMetaReason.service.js';
test('captures actual provider numeric error without secrets',()=>{
 assert.equal(metaDiagnosticReason('SOCIAL_META_REQUEST_FAILED',{status:400,metaCode:190,message:'secret'}),'SOCIAL_META_REQUEST_FAILED:HTTP_400:META_190');
});
test('rejects arbitrary provider values and preserves other errors',()=>{
 assert.equal(metaDiagnosticReason('SOCIAL_META_REQUEST_FAILED',{status:'token',metaCode:-1}),'SOCIAL_META_REQUEST_FAILED:HTTP_UNKNOWN:META_UNKNOWN');
 assert.equal(metaDiagnosticReason('OTHER',{}),'OTHER');
});
