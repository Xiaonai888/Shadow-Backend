import {createCentralRecovery} from './centralRecovery.mjs';
import {createFillReconciliation} from './fillReconciliation.mjs';
import {createPositionEventIngest} from './positionEventIngest.mjs';
import {createPositionOrderVerifier} from './positionOrderVerifier.mjs';
import {createVerifiedOrderRelease} from './verifiedOrderRelease.mjs';
import {createOrderRecoveryStore} from './orderRecoveryStore.mjs';
// One snapshot per recovery attempt, never shared across accounts or attempts.
export function createSharedRecovery({client,probe,credentialsFor,marketFor,clock=Date.now}) {
 let snapshot,credential,scope;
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
 const core=createCentralRecovery({store:createOrderRecoveryStore(client),
 accounting:createFillReconciliation({client,probe:sharedProbe,credentialsFor:sharedCredentials}),
 ingest:createPositionEventIngest({client,probe:sharedProbe,credentialsFor:sharedCredentials,marketFor,clock}),
 verify:createPositionOrderVerifier(client),release:createVerifiedOrderRelease(client),clock});
 let running;
 return {run(){if(running)return running;running=core.run().finally(()=>{snapshot=credential=scope=undefined;running=undefined;});return running;}};
}
