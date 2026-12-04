// Explicit administrator diagnostic only. Do not call a payment writer or claim RPC.
// The provider checks the immutable merchant intent, NEVER a receipt-supplied ID.
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const TRANSACTION=/^P[A-Z0-9]{12,39}$/
const blocked=new Set(['unbound','scope_mismatch','order_not_payable','missing_intent','intent_mismatch'])
const err=(code,statusCode)=>Object.assign(new Error(code),{code,statusCode})
const cents=v=>{
 const s=String(v??'')
 if(!/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(s))return null
 const [a,b='']=s.split('.');const n=Number(a)*100+Number(b.padEnd(2,'0'))
 return Number.isSafeInteger(n)&&n>0?n:null
}
function timestamp(v){return typeof v==='string'&&v.length<=64&&Number.isFinite(Date.parse(v))?Date.parse(v):null}
// Reuse the existing PayWay production settings; never send a request to sandbox
// for a production review. No new settings or credentials.
export function receiptProviderProductionConfigured(mode,url){
 if(!['production','live'].includes(String(mode??'').trim().toLowerCase()))return false
 if(!String(url??'').trim())return true
 try{const u=new URL(String(url).trim());return u.protocol==='https:'&&u.hostname==='checkout.payway.com.kh'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&u.pathname==='/api/payment-gateway/v1/payments/check-transaction-2'}catch{return false}
}
export function createReceiptProviderCheck({db,verifySettlement,isProduction=()=>false,now=Date.now}={}){
 if(typeof db?.rpc!=='function'||typeof verifySettlement!=='function'||typeof isProduction!=='function')throw new TypeError('Provider check dependencies required')
 async function context(id){
  const {data,error}=await db.rpc('shadow_receipt_provider_context_v1',{p_submission_id:id}).abortSignal(AbortSignal.timeout(5000))
  if(error)throw error.message==='RECEIPT_NOT_FOUND'?err('RECEIPT_NOT_FOUND',404):err('RECEIPT_PROVIDER_CONTEXT_UNAVAILABLE',503)
  if(!data||data.submissionId!==id)throw err('RECEIPT_PROVIDER_CONTEXT_INVALID',503)
  if(blocked.has(data.status))return {status:data.status,...(UUID.test(data.orderId??'')?{orderId:data.orderId}:{})}
  const i=data.intent
  if(data.status!=='ready'||!UUID.test(data.orderId??'')||!['pending','paid'].includes(data.orderPaymentStatus)||i?.order_id!==data.orderId||!TRANSACTION.test(i.merchant_transaction_id??'')||i.currency!=='USD'||cents(i.expected_amount_usd)===null||timestamp(i.created_at)===null||timestamp(i.expires_at)===null||timestamp(i.expires_at)<=timestamp(i.created_at))throw err('RECEIPT_PROVIDER_CONTEXT_INVALID',503)
  return {status:'ready',orderId:data.orderId,orderPaymentStatus:data.orderPaymentStatus,intent:{order_id:i.order_id,merchant_transaction_id:i.merchant_transaction_id,expected_amount_usd:i.expected_amount_usd,currency:i.currency,created_at:i.created_at,expires_at:i.expires_at}}
 }
 return async function check(submissionId){
  if(typeof submissionId!=='string'||!UUID.test(submissionId))throw err('RECEIPT_INVALID_ID',400)
  const id=submissionId.toLowerCase()
  const base={submissionId:id,canAutoApprove:false,receiptPaymentVerified:false,paymentApproved:false}
  const before=await context(id)
  if(before.status!=='ready')return {...base,...before,providerApproved:false}
  const scope={...base,orderId:before.orderId,orderPaymentStatus:before.orderPaymentStatus}
  if(!isProduction())return {...scope,status:'provider_not_configured',providerApproved:false}
  let result
  try{result=await verifySettlement(before.intent,{signal:AbortSignal.timeout(8000)})}catch{throw err('RECEIPT_PROVIDER_CHECK_UNAVAILABLE',503)}
  if(result?.confirmed!==true){if(result?.confirmed!==false)throw err('RECEIPT_PROVIDER_RESPONSE_INVALID',503);return {...scope,status:'provider_not_approved',providerApproved:false}}
  if(result.merchant_transaction_id!==before.intent.merchant_transaction_id||result.currency!=='USD'||cents(result.amount_usd)!==cents(before.intent.expected_amount_usd))throw err('RECEIPT_PROVIDER_RESPONSE_INVALID',503)
  const after=await context(id)
  // Recheck order association and state after network I/O; never use a stale proof.
  if(JSON.stringify(before)!==JSON.stringify(after))return {...base,orderId:before.orderId,status:'order_changed',providerApproved:false}
  const paid=timestamp(result.provider_paid_at)
  const paymentTimeWithinIntent=paid!==null&&paid>=timestamp(before.intent.created_at)&&paid<=timestamp(before.intent.expires_at)&&paid<=now()
  return {...scope,status:'provider_approved_for_order',providerApproved:true,paymentTimeWithinIntent}
 }
}
