import {createCentralRecovery,recoveryScope} from './centralRecovery.mjs';
import {createFillReconciliation} from './fillReconciliation.mjs';
import {createPositionEventIngest} from './positionEventIngest.mjs';
import {createPositionOrderVerifier} from './positionOrderVerifier.mjs';
import {createVerifiedOrderRelease} from './verifiedOrderRelease.mjs';
import {createOrderRecoveryStore} from './orderRecoveryStore.mjs';
import {assessRecoveryEvidence} from './recoveryEvidenceGate.mjs';
import {assertRecoveryReleaseInvariant} from './recoveryReleaseInvariant.mjs';
import {reviewRecoveryIdentity} from './recoveryIdentityPreflight.mjs';
import {reviewRecoveryFullQuantity} from './recoveryFullQuantityPreflight.mjs';
import {reviewRecoveryTerminalPartial} from './recoveryTerminalPartialReview.mjs';
import {createTerminalPartialLedgerRecorder} from './recoveryTerminalPartialLedger.mjs';
import {createPartialAtomicSettlement} from './recoveryPartialAtomicSettlement.mjs';

// One explicit central recovery attempt, using one exchange snapshot and one
// account-scoped credential lookup. No independent retry, worker or submitter.
// Missing SQL 111 evidence fields fail closed; never release an ambiguous order.
// Atomic protective continuation is opt-in ONLY after SQL 118 staging review.
// Partial ledger recording is independently opt-in and remains UNRESOLVED.
export function createSharedRecovery({client,probe,credentialsFor,marketFor,clock=Date.now,
  atomicProtectiveRelease=false,terminalPartialLedgerEnabled=false,
  terminalPartialSettlementEnabled=false,terminalPartialSellEnabled=false}) {
 if(typeof atomicProtectiveRelease!=='boolean')throw Error('INVALID_PROTECTIVE_RELEASE_CONFIG');
 if(typeof terminalPartialLedgerEnabled!=='boolean')throw Error('INVALID_PARTIAL_LEDGER_CONFIG');
 if(typeof terminalPartialSettlementEnabled!=='boolean')throw Error('INVALID_PARTIAL_SETTLEMENT_CONFIG');
 if(typeof terminalPartialSellEnabled!=='boolean'||(terminalPartialSellEnabled&&!terminalPartialSettlementEnabled))throw Error('INVALID_PARTIAL_SELL_CONFIG');
 if(terminalPartialSettlementEnabled&&!terminalPartialLedgerEnabled)
  throw Error('SETTLEMENT_REQUIRES_LEDGER');
 let snapshot,credential,scope,market,proof;
 const key=r=>JSON.stringify([r.account_id,r.id,r.symbol,r.side]);
 const sharedProbe=async args=>{
  const k=key(args.order);
  if(scope!==undefined&&scope!==k)throw Error('SCOPE_MISMATCH');
  scope=k;
  snapshot??=Promise.resolve().then(()=>probe(args)).then(v=>structuredClone(v));
  return structuredClone(await snapshot);
 };
 const sharedCredentials=async id=>{
  if(credential&&credential.id!==id)throw Error('ACCOUNT_MISMATCH');
  credential??={id,value:Promise.resolve().then(()=>credentialsFor(id))};
  return credential.value;
 };
 const sharedMarket=async symbol=>{
  if(market&&market.symbol!==symbol)throw Error('MARKET_SCOPE_MISMATCH');
  if(!market)market={symbol,value:Promise.resolve().then(()=>marketFor(symbol))};
  return structuredClone(await market.value);
 };

 const accounting=createFillReconciliation({client,probe:sharedProbe,credentialsFor:sharedCredentials});
 const ingest=createPositionEventIngest({client,probe:sharedProbe,
   credentialsFor:sharedCredentials,marketFor:sharedMarket,clock});
 const partialRecorder=createTerminalPartialLedgerRecorder({client,accounting,ingest,
   enabled:()=>terminalPartialLedgerEnabled});
 const partialSettlement=createPartialAtomicSettlement({client,
   enabled:()=>terminalPartialSettlementEnabled,sellEnabled:()=>terminalPartialSellEnabled});
 const verify=createPositionOrderVerifier(client);
 const release=createVerifiedOrderRelease(client);

 const guardedAccounting={async run(row){
  if(!['RESERVED','UNKNOWN'].includes(row?.state)||typeof row?.quantity!=='string')
   return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};
  try {
   const credentials=await sharedCredentials(row.account_id);
   if(!credentials)throw Error('NO_CREDENTIALS');
   const [packet,marketRules]=await Promise.all([
     sharedProbe({order:row,credentials}),sharedMarket(row.symbol)
   ]);
   if(!marketRules||marketRules.base+marketRules.quote!==row.symbol)
     throw Error('INVALID_MARKET');

   const identity=reviewRecoveryIdentity(row,packet?.order);
   if(identity.status!=='IDENTITY_MATCH_ONLY')
     return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};

   // Staging-only opt-in records already verified terminal partial fills in
   // the existing idempotent ledger. It never resolves the reservation, arms
   // protection or enters the full-fill release path.
   const terminalPartial=reviewRecoveryTerminalPartial({
     reservation:row,order:packet?.order,trades:packet?.trades,
     baseAsset:marketRules.base,
   });
   if(terminalPartial.status==='TERMINAL_PARTIAL_EVIDENCE_HELD'){
     if(!terminalPartialLedgerEnabled)
       return {status:'RECONCILIATION_REQUIRED',
         reviewStatus:'TERMINAL_PARTIAL_EVIDENCE_HELD',executionAllowed:false,
         safeToRelease:false};
     const recorded=await partialRecorder.run({reservation:row,review:terminalPartial});
     if(recorded.status==='PARTIAL_LEDGER_RECORDED_HELD'&&terminalPartialSettlementEnabled){
       const settled=await partialSettlement({reservation:row,ledger:recorded});
       // No fallback to the full-fill release path, even if the SQL RPC fails.
       // SQL 199 and explicit SELL opt-in are required; no legacy fallback.
       return {status:'RECONCILIATION_REQUIRED',
         reviewStatus:settled.status==='PARTIAL_SETTLED'
           ? 'PARTIAL_ATOMIC_SETTLED':'PARTIAL_SETTLEMENT_REVIEW_REQUIRED',
         executionAllowed:false,safeToRelease:false};
     }
     return {status:'RECONCILIATION_REQUIRED',
       reviewStatus:recorded.status==='PARTIAL_LEDGER_RECORDED_HELD'
         ? 'PARTIAL_LEDGER_RECORDED_HELD':'PARTIAL_LEDGER_REVIEW_REQUIRED',
       executionAllowed:false,safeToRelease:false};
   }

   const quantity=reviewRecoveryFullQuantity(row,packet?.order);
   if(quantity.status!=='FULL_QUANTITY_MATCH_ONLY')
     return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};

   const evidence=assessRecoveryEvidence({reservation:row,order:packet?.order,
     trades:packet?.trades,baseAsset:marketRules.base});
   if(evidence.status!=='EVIDENCE_COMPLETE_REQUIRES_LEDGER_VERIFICATION')
     return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};
   proof={scope:key(row),accountId:row.account_id,reservationId:row.id,
     exchangeStatus:packet.order.status,evidence,
     accounting:null,ingestion:null,positionVerification:null};
   const checked=await accounting.run(row);
   proof.accounting=checked;
   return checked;
  }catch{return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};}
 }};
 const guardedIngest={async run(row){
  if(!proof||proof.scope!==key(row)||proof.accounting?.status!=='ACCOUNTED')
   return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};
  const checked=await ingest.run(row);
  proof.ingestion=checked;
  return checked;
 }};
 const guardedVerify=async ids=>{
  if(!proof||proof.accounting?.status!=='ACCOUNTED'||proof.ingestion?.status!=='RECORDED')
   return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};
  const checked=await verify(ids);
  proof.positionVerification=checked;
  return checked;
 };
 const guardedRelease=async ids=>{
  if(!proof||proof.accountId!==ids.accountId||proof.reservationId!==ids.reservationId)
   return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};
  const guard=assertRecoveryReleaseInvariant(proof);
  if(guard.status!=='DATABASE_ATOMIC_RELEASE_STILL_REQUIRED')
   return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};
  if(!atomicProtectiveRelease)return release(ids);
  // One SQL transaction releases and binds/arms/finalizes the verified order.
  // No silent fallback: missing SQL 118 must NOT bypass protective integrity.
  try {
   const {data,error}=await client.schema('public').rpc('binance_bot_release_and_continue_protective',{
    p_account:ids.accountId,p_reservation:ids.reservationId,
   });
   return {status:!error&&data===true?'RELEASED':'RECONCILIATION_REQUIRED',executionAllowed:false};
  }catch{return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};}
 };

 const core=createCentralRecovery({store:createOrderRecoveryStore(client),
  accounting:guardedAccounting,ingest:guardedIngest,
  verify:guardedVerify,release:guardedRelease,clock});
 let running,runningKey;
 return {run(input){
  const request=recoveryScope(input);
  if(!request)return Promise.resolve({status:'RECONCILIATION_REQUIRED',executionAllowed:false});
  if(running)return runningKey===request.key?running:Promise.resolve({status:'RECONCILIATION_REQUIRED',executionAllowed:false});
  runningKey=request.key;
  running=core.run(request.scope??undefined).finally(()=>{
   snapshot=credential=scope=market=proof=undefined;
   running=undefined;runningKey=undefined;
  });
  return running;
 }};
}
