import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyDecisionEvidence} from './decisionEvidenceGate.mjs';
import {verifyRiskEvidence} from './riskEvidenceGate.mjs';
import {verifyReservationEvidence} from '../runtime/reservationEvidenceGate.mjs';
import {verifyReconciliationEvidence} from '../runtime/reconciliationEvidenceGate.mjs';
const id='shd_'+'a'.repeat(32);
const accountId='123e4567-e89b-42d3-a456-426614174000';
const controls={mode:'SPOT_DEMO',manualStop:false,entriesPaused:false,pendingOrder:false,accountSwitchPending:false};
test('decision evidence never becomes execution authorization',()=>{
 const decision={action:'RESEARCH_CANDIDATE',researchOnly:true,executionAllowed:false,symbol:'BTCUSDT',interval:'5m',candleCloseMs:1000,strategyId:'momentum',riskPolicyVersion:'v1',protectivePlan:{ok:true,researchOnly:true,executionAllowed:false,symbol:'BTCUSDT',interval:'5m'}};
 assert.deepEqual(verifyDecisionEvidence({decision,controls,account:{mode:'SPOT_DEMO',symbol:'BTCUSDT',at:1000},nowMs:1000}).accepted,true);
 assert.equal(verifyDecisionEvidence({decision:{...decision,executionAllowed:true},controls,account:{mode:'SPOT_DEMO',symbol:'BTCUSDT',at:1000},nowMs:1000}).accepted,false);
 assert.equal(verifyDecisionEvidence({decision,controls:{...controls,manualStop:true},account:{mode:'SPOT_DEMO',symbol:'BTCUSDT',at:1000},nowMs:1000}).accepted,false);
});
test('risk rejects absent inputs and never authorizes execution',()=>{
 const out=verifyRiskEvidence({controls,nowMs:1000});
 assert.equal(out.accepted,false);assert.equal(out.executionAllowed,false);
});
test('reservation blocks UNKNOWN and mismatched ownership',()=>{
 const intent={accountId,id,side:'BUY',symbol:'BTCUSDT'};
 const reservation={id,account_id:accountId,symbol:'BTCUSDT',side:'BUY',state:'RESERVED'};
 assert.equal(verifyReservationEvidence({intent,reservation,controls}).accepted,true);
 assert.equal(verifyReservationEvidence({intent,reservation:{...reservation,state:'UNKNOWN'},controls}).accepted,false);
 assert.equal(verifyReservationEvidence({intent,reservation:{...reservation,account_id:'other'},controls}).accepted,false);
});
test('reconciliation demands independently verified terminal status',()=>{
 const reservation={id,account_id:accountId,symbol:'BTCUSDT',side:'BUY',state:'RECONCILED',quantity:'1'};
 const summary={orderId:id,accountId,symbol:'BTCUSDT',side:'BUY',status:'FILLED',quantity:'1'};
 assert.equal(verifyReconciliationEvidence({reservation,summary,ledgerVerified:true}).accepted,true);
 assert.equal(verifyReconciliationEvidence({reservation,summary:{...summary,status:'NEW'},ledgerVerified:true}).accepted,false);
 assert.equal(verifyReconciliationEvidence({reservation,summary,ledgerVerified:false}).accepted,false);
});
