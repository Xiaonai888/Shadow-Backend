// Exact decimal comparison; reject lossy JSON numbers.
export function equalDecimal(a,b){
 const norm=v=>{if(typeof v!=='string'||!/^\d{1,32}(\.\d{1,18})?$/.test(v))throw Error('INVALID_DECIMAL');const [i,f='']=v.split('.');return BigInt(i)*10n**18n+BigInt(f.padEnd(18,'0'));};
 try{return norm(a)===norm(b)}catch{return false}
}
export function matchesProtectedExecution(d,r){
 return !!d&&!!r&&r.account_id===d.accountId&&r.id===d.id&&r.symbol===d.symbol&&r.side==='BUY'&&r.order_type==='LIMIT'&&r.state==='RESERVED'&&r.protection_id===d.id&&r.protection_account_id===d.accountId&&r.protection_symbol===d.symbol&&[['quantity','quantity'],['price','limit_price'],['reservedQuote','reserved_quote'],['price','entry_price'],['stopPrice','stop_price'],['targetPrice','target_price']].every(([a,b])=>equalDecimal(d[a],r[b]));
}
