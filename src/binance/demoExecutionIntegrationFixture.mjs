// Offline fixture only. Never connect to a real database or exchange.
export const draft=Object.freeze({accountId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',decisionId:'integration-1',symbol:'BTCUSDT',side:'BUY',quantity:'0.01'});
export function fixture({loseReply=false,failRead=false}={}){
 let row=null,writes=0,reads=0;
 const client={schema(s){if(s!=='public')throw Error('schema');return {
 async rpc(name,a){if(name!=='binance_bot_reserve_order')throw Error('unexpected RPC');writes++;if(row)return {data:false};row={id:a.p_id,account_id:a.p_account,symbol:a.p_symbol,side:a.p_side,quantity:a.p_quantity,state:'RESERVED'};if(loseReply)throw Error('lost response');return {data:true};},
 from(t){if(t!=='binance_bot_order_reservations')throw Error('table');const filters={};return {select(){return this},eq(k,v){filters[k]=v;return this},async limit(n){reads++;if(n!==2||failRead)throw Error('read failed');return {data:row&&Object.entries(filters).every(([k,v])=>row[k]===v)?[{...row}]:[]}}};}
 };}};
 return {client,get writes(){return writes},get reads(){return reads}};
}
