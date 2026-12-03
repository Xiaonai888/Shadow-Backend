// Read-only, admin-facing diagnostic. No release, claim, stock, or balance writes.
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const statuses=new Set(['receipt_not_submitted','awaiting_order_binding','scope_review','transaction_conflict','bank_match_review','order_amount_review','order_state_review','payment_time_review','candidate_manual_review'])
const keys=['scope','exactBankMatch','orderAmount','unpaidLooking','paymentAfterOrder','noPreorderConflict','trustedOrderPaymentLink','sharedAtomicClaim','verifiedFinalizer']
const fail=(code,statusCode)=>Object.assign(new Error(code),{code,statusCode})
export function createReceiptApprovalReadiness({db,expectedOutlet}={}){
 if(typeof db?.rpc!=='function')throw new TypeError('Database required')
 return async function inspect(submissionId){
  if(typeof submissionId!=='string'||!UUID.test(submissionId))throw fail('RECEIPT_INVALID_ID',400)
  const id=submissionId.toLowerCase()
  const outlet=typeof expectedOutlet==='string'&&expectedOutlet.trim()&&expectedOutlet.trim().length<=200?expectedOutlet.trim():null
  const {data,error}=await db.rpc('shadow_receipt_approval_readiness_v1',{p_submission_id:id,p_expected_outlet:outlet}).abortSignal(AbortSignal.timeout(5000))
  if(error)throw ['RECEIPT_NOT_FOUND','RECEIPT_ORDER_NOT_FOUND'].includes(error.message)?fail('RECEIPT_NOT_FOUND',404):fail('RECEIPT_APPROVAL_CHECK_UNAVAILABLE',503)
  if(!data||data.submissionId!==id||!statuses.has(data.status)||data.canAutoApprove!==false||data.paymentApproved!==false||!data.checks||typeof data.checks!=='object'||Array.isArray(data.checks))throw fail('RECEIPT_APPROVAL_INVALID_RESPONSE',503)
  const unbound=['receipt_not_submitted','awaiting_order_binding'].includes(data.status)
  if(unbound?Object.keys(data.checks).length!==0||data.orderId!=null:!UUID.test(data.orderId??'')||!keys.every(k=>typeof data.checks[k]==='boolean')||data.checks.trustedOrderPaymentLink!==false||data.checks.sharedAtomicClaim!==false||data.checks.verifiedFinalizer!==false)throw fail('RECEIPT_APPROVAL_INVALID_RESPONSE',503)
  const checks=unbound?{}:Object.fromEntries(keys.map(k=>[k,data.checks[k]]))
  return {submissionId:id,...(unbound?{}:{orderId:data.orderId}),status:data.status,checks,canAutoApprove:false,paymentApproved:false}
 }
}
