import {orderIntent} from './orderIntent.mjs';
import {createDemoRiskProtectedReservation} from './demoRiskProtectedReservation.mjs';
import {createExecutionClaimReadback} from './demoExecutionClaimReadback.mjs';
import {createOrderRecoveryStore} from './orderRecoveryStore.mjs';
import {equalDecimal} from './demoProtectedExecutionReview.mjs';

// Explicit, isolated Spot Demo STAGING handoff. A verified protected reservation
// is NOT exchange execution approval. This assembly cannot sign, submit, retry,
// release, or schedule any order. Existing SQL 135 is the atomic writer.
export function createDemoRiskProtectedHandoffAssembly({
  client, accountId, riskChecks, activeAccount, planFor,
  enabled=()=>false, isolatedStaging=()=>false
}={}) {
  if(typeof client?.schema!=='function'||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(accountId??'')||
    typeof riskChecks?.beforeReservation!=='function'||
    typeof riskChecks?.beforeSubmission!=='function'||
    typeof activeAccount?.current!=='function'||
    typeof planFor!=='function'||typeof enabled!=='function'||
    typeof isolatedStaging!=='function')throw Error('INVALID_PROTECTED_HANDOFF_DEPENDENCIES');
  const trustedAccount=accountId.toLowerCase();
  const active=()=>{try{return enabled()===true&&isolatedStaging()===true;}catch{return false;}};
  const reserve=createDemoRiskProtectedReservation({client,enabled:active});
  const readClaim=createExecutionClaimReadback({client});
  const recoveryStore=createOrderRecoveryStore(client);
  const deny=status=>Object.freeze({status,executionAllowed:false,retryAllowed:false,releaseAllowed:false});
  let busy=false,held=false;
  const accountCurrent=async()=>{
    try{return active()&&(await activeAccount.current())?.id===trustedAccount&&active();}
    catch{return false;}
  };
  const validPlan=p=>p&&typeof p==='object'&&!Array.isArray(p)&&
    [p.entryPrice,p.stopPrice,p.targetPrice].every(v=>
      typeof v==='string'&&/^\d{1,16}(\.\d{1,16})?$/.test(v)&&/[1-9]/.test(v))&&
    decimalValue(p.stopPrice)<decimalValue(p.entryPrice)&&
    decimalValue(p.entryPrice)<decimalValue(p.targetPrice);
  async function readProtectedDraft(intent,plan){
    const {data,error}=await client.schema('public').from('binance_bot_protective_drafts')
      .select('reservation_id,account_id,symbol,entry_price,stop_price,target_price')
      .eq('reservation_id',intent.id).eq('account_id',intent.accountId).limit(2);
    if(error||!Array.isArray(data)||data.length!==1)return false;
    const row=data[0];
    return row?.reservation_id===intent.id&&row.account_id===intent.accountId&&
      row.symbol===intent.symbol&&equalDecimal(row.entry_price,plan.entryPrice)&&
      equalDecimal(row.stop_price,plan.stopPrice)&&equalDecimal(row.target_price,plan.targetPrice);
  }
  return Object.freeze({
    capabilities:Object.freeze({submit:false,retry:false,release:false,realTrading:false}),
    async stage(input){
      if(!active())return deny('DISABLED');
      if(busy)return deny('BUSY');
      if(held)return deny('RECONCILIATION_REQUIRED');
      busy=true;
      try{
        const intent=orderIntent(input);
        if(intent.accountId!==trustedAccount||intent.side!=='BUY'||
          (input?.id!==undefined&&input.id!==intent.id))return deny('INVALID_SCOPE');
        if(!await accountCurrent())return deny('ACCOUNT_CHANGED');
        const pending=await recoveryStore.pending();
        if(!Array.isArray(pending)||pending.length!==0)return deny('RECOVERY_REQUIRED');
        if(!await accountCurrent())return deny('ACCOUNT_CHANGED');
        const plan=await planFor(intent);
        if(!validPlan(plan)||!active())return deny('PLAN_UNAVAILABLE');
        if(await riskChecks.beforeReservation(intent)!==true||!active())
          return deny('RISK_BLOCKED');
        if(!await accountCurrent())return deny('ACCOUNT_CHANGED');
        // From here a database timeout can mean commit. Never retry.
        held=true;
        if(await reserve(intent,plan)!==true||!active())
          return deny('RECONCILIATION_REQUIRED');
        const claim=await readClaim(intent);
        if(claim?.state!=='RESERVED'||!equalDecimal(claim.quantity,intent.quantity)||
          !await readProtectedDraft(intent,plan)||!await accountCurrent())
          return deny('RECONCILIATION_REQUIRED');
        // Existing post-reservation risk check was required by construction but
        // previously never used. It must pass after the durable readback;
        // this is still only an isolated review, NOT submission approval.
        if(await riskChecks.beforeSubmission(intent)!==true||!active()||
           !await accountCurrent())return deny('RECONCILIATION_REQUIRED');
        return deny('PROTECTED_RESERVATION_VERIFIED_HELD');
      }catch{return deny(held?'RECONCILIATION_REQUIRED':'PREFLIGHT_UNAVAILABLE');}
      finally{busy=false;}
    }
  });
}

function decimalValue(v){
  const [whole,fraction='']=v.split('.');
  return BigInt(whole)*10n**16n+BigInt(fraction.padEnd(16,'0'));
}
