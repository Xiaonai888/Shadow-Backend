// JSON-only order association. Never calls a payment-release or transaction claim RPC.
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const error = (code,statusCode) => Object.assign(new Error(code),{code,statusCode})
const validId = value => {
  if(typeof value!=='string'||!UUID.test(value)) throw error('RECEIPT_INVALID_ID',400)
  return value.toLowerCase()
}
const statuses = Object.freeze({RECEIPT_INVALID_ID:400,RECEIPT_INVALID_PAGE:400,RECEIPT_NOT_FOUND:404,RECEIPT_ORDER_NOT_FOUND:404,RECEIPT_ACCESS_DENIED:403,RECEIPT_ORDER_BINDING_CONFLICT:409,RECEIPT_ORDER_INVALID:409})
export function createReceiptOrderBinding({db}={}) {
  if(typeof db?.rpc!=='function') throw new TypeError('Database required')
  async function bind(readerId,submissionId,orderId) {
    const reader=validId(readerId),submission=validId(submissionId),order=validId(orderId)
    const {data,error:failure}=await db.rpc('shadow_receipt_bind_order_v1',{
      p_submission_id:submission,p_reader_id:reader,p_order_id:order,
    }).abortSignal(AbortSignal.timeout(5000))
    if(failure) {
      const code=String(failure.message??'')
      throw Object.hasOwn(statuses,code)?error(code,statuses[code]):error('RECEIPT_BINDING_UNAVAILABLE',503)
    }
    if(data?.submissionId!==submission||data.orderId!==order||data.status!=='bound_for_review'||data.paymentApproved!==false||
       data.currency!=='USD'||typeof data.orderPaymentStatus!=='string'||!data.orderPaymentStatus||
       !Number.isSafeInteger(data.orderAmountMinor)||data.orderAmountMinor<=0||!Number.isFinite(Date.parse(data.boundAt))) {
      throw error('RECEIPT_BINDING_INVALID_RESPONSE',503)
    }
    return {submissionId:submission,orderId:order,boundAt:data.boundAt,status:data.status,
      orderPaymentStatus:data.orderPaymentStatus,orderAmountMinor:data.orderAmountMinor,currency:'USD',paymentApproved:false}
  }
  async function list(readerId,submissionId,page=1) {
    const reader=validId(readerId),submission=validId(submissionId)
    if(!Number.isSafeInteger(page)||page<1||page>1000)throw error('RECEIPT_INVALID_PAGE',400)
    const {data,error:failure}=await db.rpc('shadow_receipt_order_candidates_v1',{
      p_submission_id:submission,p_reader_id:reader,p_page:page,
    }).abortSignal(AbortSignal.timeout(5000))
    if(failure){const code=String(failure.message??'');throw Object.hasOwn(statuses,code)?error(code,statuses[code]):error('RECEIPT_BINDING_UNAVAILABLE',503)}
    const invalid=()=>error('RECEIPT_BINDING_INVALID_RESPONSE',503)
    if(!data||data.submissionId!==submission||data.page!==page||data.paymentApproved!==false||typeof data.hasMore!=='boolean'||!Array.isArray(data.items)||data.items.length>10||
      (data.boundOrderId!==null&&(!UUID.test(data.boundOrderId??'')||data.items.length!==0||data.hasMore)))throw invalid()
    const seen=new Set()
    const items=data.items.map(o=>{
      if(!UUID.test(o?.orderId??'')||seen.has(o.orderId)||!Number.isSafeInteger(o.amountMinor)||o.amountMinor<1||typeof o.paymentStatus!=='string'||!o.paymentStatus||o.paymentStatus.length>100||!Number.isFinite(Date.parse(o.createdAt)))throw invalid()
      seen.add(o.orderId)
      return {orderId:o.orderId,amountMinor:o.amountMinor,paymentStatus:o.paymentStatus,createdAt:o.createdAt}
    })
    return {submissionId:submission,boundOrderId:data.boundOrderId,items,hasMore:data.hasMore,page,paymentApproved:false}
  }
  return {bind,list}
}
