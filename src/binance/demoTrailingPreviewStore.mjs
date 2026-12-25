export function createDemoTrailingPreviewStore(client) {
 if(typeof client?.schema!=='function') throw Error('INVALID_CLIENT');
 return Object.freeze({async record(state,quote){
  try {
   const {data,error}=await client.schema('public').rpc('binance_bot_record_trailing_preview',{
    p_account:state.accountId,p_entry:state.reservationId,p_symbol:state.symbol,p_trade:state.lastTradeId,p_executed:state.lastExecutedAt,p_bid:quote.bid,p_at:new Date(quote.at).toISOString()});
   return !error&&data?.status==='PEAK_RECORDED'&&data.researchOnly===true&&data.executionAllowed===false&&typeof data.peak==='string'?data.peak:null;
  } catch {return null;}
 }});
}
