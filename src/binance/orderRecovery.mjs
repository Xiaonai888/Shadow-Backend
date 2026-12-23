// Read-only recovery. Never releases a reservation before durable fill reconciliation.
export function createOrderRecovery({store,credentialsFor,probe,clock=Date.now}){
 let pending,lastAt=-Infinity,last;
 return {check(){if(pending)return pending;if(clock()-lastAt<300000)return Promise.resolve(last);
 pending=(async()=>{try{const rows=await store.pending();if(!Array.isArray(rows)||rows.length>1)throw Error('INVALID_PENDING');if(!rows.length)return {status:'CLEAR',executionAllowed:false};const order=rows[0];const credentials=await credentialsFor(order.account_id);if(!credentials)throw Error('NO_CREDENTIALS');const result=await probe({order,credentials});if(!result){await store.markUnknown(order.id);return {status:'UNKNOWN',executionAllowed:false};}return {status:'RECONCILIATION_REQUIRED',exchangeStatus:result.status,executionAllowed:false};}catch{return {status:'UNAVAILABLE',executionAllowed:false};}})().then(v=>{last=v;lastAt=clock();return v;}).finally(()=>{pending=null;});return pending;}};
}
