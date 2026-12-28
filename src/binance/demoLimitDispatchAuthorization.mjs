import {buildLimitWireContract} from './demoRiskLimitWireContract.mjs';
import {matchesProtectedExecution} from './demoProtectedExecutionReview.mjs';

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const deny=status=>Object.freeze({status,executionAllowed:false,dispatchAuthorized:false});

// SERVER-ONLY assembly. This is an isolated, OFF-by-default authorization
// boundary, not a scheduler, HTTP route, or permission to trade live funds.
// The caller supplies a trusted server-side draft and DB readback, never a
// browser-authored draft. SQL 193 must also be reviewed/granted separately.
export function createDemoLimitDispatchAuthorization({
  client,accountId,draftFor,readback,enabled=()=>false,beforeClaim
}={}) {
  if(typeof client?.schema!=='function'||!UUID.test(accountId??'')||
     typeof draftFor!=='function'||typeof readback!=='function'||
     typeof enabled!=='function'||(beforeClaim!==undefined&&typeof beforeClaim!=='function'))
    throw Error('INVALID_DISPATCH_AUTHORIZATION_DEPENDENCIES');
  const account=accountId.toLowerCase();
  const attempted=new Set();
  const active=()=>{try{return enabled()===true;}catch{return false;}};
  return async wire=>{
    if(!active())return deny('DISABLED');
    try{
      if(!wire||typeof wire!=='object'||Array.isArray(wire)||
         !/^shd_[0-9a-f]{32}$/.test(wire.newClientOrderId??''))
        return deny('INVALID_SCOPE');
      const draft=await draftFor(wire.newClientOrderId);
      if(!active())return deny('DISABLED');
      if(!draft||draft.accountId?.toLowerCase()!==account||
         draft.id!==wire.newClientOrderId)return deny('INVALID_SCOPE');
      const expected=buildLimitWireContract(draft);
      const keys=['symbol','side','type','timeInForce','quantity','price','newClientOrderId'];
      if(keys.some(k=>expected[k]!==wire[k]))return deny('PAYLOAD_MISMATCH');
      // The only trusted financial values originate from the server-side draft.
      const row=await readback(draft);
      if(!active()||!matchesProtectedExecution(draft,row))
        return deny('RESERVATION_MISMATCH');
      // Runtime can revoke permission after the async readback and before the
      // irreversible one-shot SQL claim. A claim is not an HTTP permit.
      if(beforeClaim!==undefined &&
         ((await beforeClaim(Object.freeze(structuredClone(draft)),expected))!==true || !active()))
        return deny('RISK_BLOCKED');
      const key=`${account}:${expected.newClientOrderId}`;
      if(attempted.has(key))return deny('RECONCILIATION_REQUIRED');
      if(!active())return deny('DISABLED');
      attempted.add(key); // Before the RPC: timeout can mean committed.
      const {data,error}=await client.schema('public').rpc(
        'binance_bot_authorize_demo_limit_dispatch',{
          p_account:account,p_id:draft.id,p_symbol:draft.symbol,
          p_quantity:draft.quantity,p_price:draft.price,
          p_reserved:draft.reservedQuote,p_stop:draft.stopPrice,
          p_target:draft.targetPrice,
        });
      if(!active()||error||data!==true)return deny('RECONCILIATION_REQUIRED');
      // A scoped one-shot SQL claim, not an exchange ACK/fill or real trading.
      return Object.freeze({status:'DURABLE_DISPATCH_AUTHORIZED',
        orderId:expected.newClientOrderId,accountId:account,
        symbol:expected.symbol,quantity:expected.quantity,price:expected.price,
        dispatchAuthorized:true,executionAllowed:false});
    }catch{return deny('RECONCILIATION_REQUIRED');}
  };
}
