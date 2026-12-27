/**
 * Trusted, bounded, read-only scope source for ONE existing research tick.
 * Never takes account/reservation/symbol from a job, URL or environment-derived
 * position guess. It only accepts the fixed server-owned account ID.
 */
import {scheduledSlot, INTERVAL_MS} from '../../demoWorkerSchedulePolicy.mjs';
import {normalizeProtectiveTickScope} from './protectiveExitTickBoundary.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID=(x)=>Number.isSafeInteger(x)&&x>=0;
const DENY=Object.freeze({researchOnly:true,executionAllowed:false});
export function createProtectiveExitTrustedScopeReader({client,reader,accountId,
  enabled=()=>false,isolatedStaging=()=>false,clock=Date.now,maxReadMs=3000}={}){
  if(typeof client?.schema!=='function'||typeof reader?.read!=='function'||
     typeof accountId!=='string'||!UUID.test(accountId)||
     typeof enabled!=='function'||typeof isolatedStaging!=='function'||
     typeof clock!=='function'||!Number.isSafeInteger(maxReadMs)||
     maxReadMs<1||maxReadMs>5000)
    throw Error('INVALID_TRUSTED_PROTECTIVE_SCOPE_DEPENDENCIES');
  const account=accountId.toLowerCase();
  let closed=false,pending=null,lastStatus='NOT_RUN',reads=0;
  const allowed=()=>{try{return !closed&&enabled()===true&&isolatedStaging()===true;}catch{return false;}};
  const now=()=>{const v=clock();if(!VALID(v))throw Error('INVALID_CLOCK');return v;};
  const table=name=>client.schema('public').from(name);
  async function current(){
    try{
      if(!allowed())return null;
      const active=await table('binance_bot_active_account')
        .select('account_id').eq('singleton',true).limit(1).maybeSingle();
      if(!allowed()||active?.error||active?.data?.account_id?.toLowerCase?.()!==account)return null;
      const owner=await table('binance_bot_accounts')
        .select('id,connected').eq('id',account).limit(1).maybeSingle();
      if(!allowed()||owner?.error||owner?.data?.id?.toLowerCase?.()!==account||owner.data.connected!==true)return null;
      return account;
    }catch{return null;}
  }
  function read(scheduledTime){
    if(!allowed()){lastStatus='DISABLED';return Promise.resolve(null);}
    if(pending){lastStatus='BUSY';return Promise.resolve(null);}
    if(!VALID(scheduledTime)||scheduledTime%INTERVAL_MS!==0){lastStatus='INVALID_SLOT';return Promise.resolve(null);}
    const op=(async()=>{
      if(reads<Number.MAX_SAFE_INTEGER)reads++;
      try{
        const started=now();
        if(scheduledSlot(started)!==scheduledTime)return null;
        if(await current()!==account)return null;
        // No arbitrary list: two results mean ambiguous open positions; fail closed.
        const rows=await table('binance_bot_protective_state')
          .select('reservation_id,account_id,symbol').eq('account_id',account)
          .limit(2);
        if(!allowed()||rows?.error||!Array.isArray(rows?.data)||rows.data.length!==1)return null;
        const raw=rows.data[0];
        const scope=normalizeProtectiveTickScope({accountId:raw?.account_id,
          reservationId:raw?.reservation_id,symbol:raw?.symbol});
        if(!scope||scope.accountId!==account)return null;
        // Existing SQL 124 snapshot verifies armed revision, owned position,
        // pending reservations, active connected account and demo control.
        const state=await reader.read(scope);
        if(!allowed()||state?.status!=='ARMED_SNAPSHOT'||
           state?.researchOnly!==true||state.executionAllowed!==false||
           state.accountId!==account||state.reservationId!==scope.reservationId||
           state.symbol!==scope.symbol)return null;
        if(await current()!==account||!allowed())return null;
        const finished=now();
        if(finished<started||finished-started>maxReadMs||
           scheduledSlot(finished)!==scheduledTime)return null;
        // Exactly one final active check after any asynchronous dependency.
        // The driver checks it again around its own monitor reads.
        if(!allowed())return null;
        return scope;
      }catch{return null;}
    })();
    const settled=op.then(x=>{
      lastStatus=x?'SCOPE_VERIFIED':'SCOPE_UNAVAILABLE';return x;
    },()=>{lastStatus='SCOPE_UNAVAILABLE';return null;});
    pending=settled;
    void settled.finally(()=>{if(pending===settled)pending=null;});
    return settled;
  }
  return Object.freeze({
    read,
    activeAccount:current,
    async close(){closed=true;try{await pending;}catch{}},
    diagnostics(){return Object.freeze({...DENY,closed,inFlight:pending!==null,
      reads,lastStatus});}
  });
}
