// Explicit isolated-staging composition of existing protective preview ->
// atomic reserve -> bounded readback. No scheduler, network client or order API.
// `load` must be a trusted server-owned scoped database snapshot provider;
// never pass HTTP body fields or browser quotes into it.
import {protectiveExitPreview} from './protectiveExitPreview.mjs';
import {createProtectiveExitReadbackGate} from './protectiveExitReadbackGate.mjs';
import {orderIntent} from '../../orderIntent.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESERVATION = /^shd_[a-f0-9]{32}$/;
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const DECISION = /^[\w-]{1,100}$/;
const deny = status => Object.freeze({status, researchOnly:true, executionAllowed:false,
  submitAllowed:false, retryAllowed:false, releaseAllowed:false});

export function createProtectiveExitStagingBridge({client,load,reservation,
  enabled=()=>false,isolatedStaging=()=>false,clock=Date.now}={}) {
  if (typeof client?.schema !== 'function' || typeof load !== 'function' ||
      typeof reservation?.reserve !== 'function' || typeof enabled !== 'function' ||
      typeof isolatedStaging !== 'function' || typeof clock !== 'function')
    throw Error('INVALID_EXIT_STAGING_DEPENDENCIES');
  const readback=createProtectiveExitReadbackGate(client);
  const active=()=>{try{return enabled()===true&&isolatedStaging()===true;}catch{return false;}};
  let busy=false,held=false;
  return Object.freeze({
    async run({accountId,entryReservationId,symbol,decisionId}={}) {
      if (!active()) return deny('DISABLED');
      if (busy) return deny('BUSY');
      // A prior reservation or any uncertain write holds this process until
      // an independent reconciliation. Restart does NOT clear SQL claim fences.
      if (held) return deny('RECONCILIATION_REQUIRED');
      if (typeof accountId!=='string'||!UUID.test(accountId)||
          !RESERVATION.test(entryReservationId??'')||!SYMBOL.test(symbol??'')||
          !DECISION.test(decisionId??'')) return deny('INVALID_SCOPE');
      busy=true;
      try {
        const scope=Object.freeze({accountId:accountId.toLowerCase(),entryReservationId,symbol,decisionId});
        const evidence=await load(scope);
        if (!active()) return deny('DISABLED');
        const nowMs=clock();
        if (!Number.isSafeInteger(nowMs)||nowMs<0||evidence?.record?.accountId!==scope.accountId||
            evidence.record.symbol!==symbol||evidence.position?.accountId!==scope.accountId||
            evidence.position.symbol!==symbol||evidence?.quote?.symbol!==symbol||
            evidence?.controls?.entriesPaused!==false) return deny('EVIDENCE_SCOPE_MISMATCH');
        const preview=protectiveExitPreview({record:evidence.record,position:evidence.position,
          quote:evidence.quote,controls:evidence.controls,nowMs});
        if (!active()) return deny('DISABLED');
        if (!['STOP_LOSS_PREVIEW','TAKE_PROFIT_PREVIEW'].includes(preview.status)||
            preview.executionAllowed!==false||preview.researchOnly!==true)
          return deny(preview.status==='HOLD'?'HOLD': 'PREVIEW_BLOCKED');
        const trigger=preview.status==='STOP_LOSS_PREVIEW'?'STOP_LOSS':'TAKE_PROFIT';
        // Reserve uses its OWN server-injected testnet quote reader, and SQL
        // independently checks ledger, revision, current position and trigger.
        const expectedExitId=orderIntent({accountId:scope.accountId,decisionId,
          symbol,side:'SELL',quantity:evidence.record.quantity}).id;
        if (expectedExitId===entryReservationId) return deny('IDENTITY_CONFLICT');
        held=true; // A lost write reply must never cause automatic retry.
        const result=await reservation.reserve({...scope,quantity:evidence.record.quantity,
          trigger,preview,controls:evidence.controls});
        if (!active()||result?.status!=='EXIT_RESERVED_NOT_SUBMITTED'||
            result.executionAllowed!==false||result.reservationId!==expectedExitId)
          return deny('RECONCILIATION_REQUIRED');
        const verified=await readback.inspect({...scope,quantity:evidence.record.quantity,
          exitReservationId:result.reservationId});
        return deny(active()&&verified.status==='EXIT_RESERVATION_READBACK_VERIFIED'
          ?'EXIT_RESERVED_VERIFIED_HELD':'RECONCILIATION_REQUIRED');
      } catch {return deny('RECONCILIATION_REQUIRED');}
      finally {busy=false;}
    }
  });
}
