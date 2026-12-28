const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const ID=/^shd_[a-f0-9]{32}$/;
const SYMBOL=/^[A-Z0-9]{2,16}USDT$/;
const DECIMAL=/^(0|[1-9]\d{0,29})(\.\d{1,18})?$/;
const SCALE=10n**18n;
const held=status=>Object.freeze({status,executionAllowed:false,
  safeToRelease:false,submitAllowed:false,retryAllowed:false});
const units=value=>{
  if(typeof value!=='string'||!DECIMAL.test(value))throw Error('INVALID_DECIMAL');
  const [whole,fraction='']=value.split('.');
  return BigInt(whole)*SCALE+BigInt(fraction.padEnd(18,'0'));
};

// Explicit recovery-only stage for a verified terminal partial fill.
// Uses existing idempotent fill-summary and position-event RPCs, then a NEW
// read-only SQL 194 ledger verifier. NEVER resolves the order, arms protection,
// sends SELL, or grants any POST/release permission. Disabled by default.
export function createTerminalPartialLedgerRecorder({client,accounting,ingest,
  enabled=()=>false}={}){
  if(typeof client?.schema!=='function'||typeof accounting?.run!=='function'||
     typeof ingest?.run!=='function'||typeof enabled!=='function')
    throw Error('INVALID_PARTIAL_LEDGER_DEPENDENCIES');
  let busy=false,attempted=false;
  const active=()=>{try{return enabled()===true;}catch{return false;}};
  return Object.freeze({async run({reservation,review}={}){
    if(!active())return held('DISABLED');
    if(busy)return held('BUSY');
    if(attempted)return held('RECONCILIATION_REQUIRED');
    try{
      if(!reservation||!review||!UUID.test(reservation.account_id??'')||
        !ID.test(reservation.id??'')||!SYMBOL.test(reservation.symbol??'')||
        !['BUY','SELL'].includes(reservation.side)||
        !['RESERVED','UNKNOWN'].includes(reservation.state)||
        review.status!=='TERMINAL_PARTIAL_EVIDENCE_HELD'||
        review.executionAllowed!==false||review.safeToRelease!==false||
        review.positionWriteAllowed!==false||review.submitAllowed!==false||
        review.retryAllowed!==false||review.accountId!==reservation.account_id||
        review.reservationId!==reservation.id||review.symbol!==reservation.symbol||
        review.side!==reservation.side||
        !Number.isInteger(review.tradeCount)||review.tradeCount<1||review.tradeCount>20)
        return held('INVALID_PARTIAL_SCOPE');
      const requested=units(reservation.quantity);
      const filled=units(review.filledBase);
      const remaining=units(review.remainingBase);
      const quote=units(review.quoteQuantity);
      if(requested<=0n||filled<=0n||filled>=requested||remaining<=0n||
         filled+remaining!==requested||quote<=0n)return held('INVALID_PARTIAL_QUANTITY');
      if(reservation.side==='BUY'){
        const net=units(review.netBoughtBase);
        if(net<=0n||net>filled)return held('INVALID_PARTIAL_NET_BASE');
      }else if(Object.hasOwn(review,'netBoughtBase'))return held('INVALID_PARTIAL_NET_BASE');
    }catch{return held('INVALID_PARTIAL_SCOPE');}

    busy=true;
    attempted=true; // Never auto-retry ambiguous writes in this instance.
    try{
      const scope=Object.freeze(structuredClone(reservation));
      if(!active())return held('RECONCILIATION_REQUIRED');
      const recorded=await accounting.run(scope);
      if(recorded?.status!=='ACCOUNTED'||!active())return held('RECONCILIATION_REQUIRED');
      const position=await ingest.run(scope);
      if(position?.status!=='RECORDED'||!active())return held('RECONCILIATION_REQUIRED');
      const {data,error}=await client.schema('public').rpc(
        'binance_bot_verify_terminal_partial_ledger',{
          p_account:scope.account_id,p_reservation:scope.id,
        });
      if(error||data!==true||!active())return held('RECONCILIATION_REQUIRED');
      // The reservation MUST remain RESERVED/UNKNOWN until a separate,
      // independently reviewed atomic partial-settlement path exists.
      return held('PARTIAL_LEDGER_RECORDED_HELD');
    }catch{return held('RECONCILIATION_REQUIRED');}
    finally{busy=false;}
  }});
}
