const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE=/^\d{4}-\d{2}-\d{2}$/;

/** Backend-only service-role adapter. Caller must authorize the owner and account.
 * Two bounded database RPCs: no wide table reads, caching, or background polling.
 */
export function createPositionReportStore(client){
  if (!client || typeof client.schema!=='function') throw Error('INVALID_CLIENT');
  async function call(name,args){
    const {data,error}=await client.schema('public').rpc(name,args);
    if(error||!Array.isArray(data)||data.length>10)throw Error('POSITION_REPORT_UNAVAILABLE');
    return data;
  }
  function validated(accountId,limit){
    if(typeof accountId!=='string'||!UUID.test(accountId))throw Error('INVALID_ACCOUNT');
    if(!Number.isSafeInteger(limit)||limit<1||limit>10)throw Error('INVALID_LIMIT');
    return {accountId,limit};
  }
  return {
    daily(accountId,{limit=10,before=null}={}){
      validated(accountId,limit);
      if(before!==null && (typeof before!=='string'||!DATE.test(before)||
        Number.isNaN(Date.parse(before+'T00:00:00Z')) ||
        new Date(before+'T00:00:00Z').toISOString().slice(0,10)!==before))
        throw Error('INVALID_CURSOR');
      return call('binance_bot_daily_position_pnl',
        {p_account:accountId,p_limit:limit,p_before:before});
    },
    positions(accountId,{limit=10}={}){
      validated(accountId,limit);
      return call('binance_bot_position_snapshot',{p_account:accountId,p_limit:limit});
    }
  };
}
