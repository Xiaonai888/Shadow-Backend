const scale=10n**18n;
function units(v){if(typeof v!=='string'||!/^\d{1,20}(\.\d{1,18})?$/.test(v))throw Error('INVALID_DECIMAL');const [a,b='']=v.split('.');return BigInt(a)*scale+BigInt(b.padEnd(18,'0'));}
const decimal=n=>`${n/scale}.${String(n%scale).padStart(18,'0')}`;
export function reconcileFills(order,trades){
 if(!['FILLED','CANCELED','EXPIRED','EXPIRED_IN_MATCH','REJECTED'].includes(order.status)||!Array.isArray(trades)||trades.length>1000)throw Error('INCOMPLETE_ORDER');
 let qty=0n,quote=0n;const fees=new Map(),ids=new Set();
 for(const t of trades){if(String(t.orderId)!==String(order.orderId)||t.symbol!==order.symbol||t.isBuyer!==(order.side==='BUY')||!/^\d+$/.test(String(t.id))||ids.has(String(t.id))||! /^[A-Z0-9]{1,20}$/.test(t.commissionAsset))throw Error('INVALID_FILL');ids.add(String(t.id));const q=units(t.qty),p=units(t.quoteQty);if(q<=0n||p<=0n)throw Error('INVALID_FILL');qty+=q;quote+=p;fees.set(t.commissionAsset,(fees.get(t.commissionAsset)||0n)+units(t.commission));}
 if(qty!==units(order.executedQty)||quote!==units(order.cummulativeQuoteQty))throw Error('FILL_TOTAL_MISMATCH');
 return {exchangeOrderId:String(order.orderId),status:order.status,quantity:decimal(qty),quoteQuantity:decimal(quote),fees:Object.fromEntries([...fees].sort().map(([k,v])=>[k,decimal(v)])),tradeIds:[...ids].sort()};
}
