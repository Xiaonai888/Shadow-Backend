// Pure orchestration: dependency-injected for unit tests; no image bytes or financial approval.
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const TYPES=new Set(['image/jpeg','image/png','image/webp'])
const err=(code,statusCode=400)=>Object.assign(new Error(code),{code,statusCode})
const id=v=>{if(typeof v!=='string'||!UUID.test(v))throw err('RECEIPT_INVALID_ID');return v.toLowerCase()}
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const fields=(v,allowed)=>{if(!plain(v)||Object.keys(v).some(k=>!allowed.includes(k)))throw err('RECEIPT_INVALID_JSON')}
const dbError=e=>{
  const code=String(e?.message||'')
  const statuses={RECEIPT_NOT_FOUND:404,RECEIPT_CONTEXT_CONFLICT:409,RECEIPT_ALREADY_SUBMITTED:409,RECEIPT_TICKET_EXPIRED:409,RECEIPT_OBJECT_MISMATCH:409,RECEIPT_INVALID_CONTEXT:400,RECEIPT_INVALID_OCR:400,RECEIPT_INVALID_FIELDS:400,RECEIPT_INVALID_FIELD:400,RECEIPT_INVALID_ID:400,RECEIPT_INVALID_CURRENCY:400,RECEIPT_INVALID_AMOUNT:400,RECEIPT_INVALID_WARNINGS:400,RECEIPT_INVALID_WARNING:400}
  return Object.hasOwn(statuses,code)?err(code,statuses[code]):err('RECEIPT_DATABASE_UNAVAILABLE',503)
}
export function createReceiptApi({db,access,r2,now=Date.now,notifySubmitted}) {
  async function rpc(name,args){const {data,error}=await db.rpc(name,args).abortSignal(AbortSignal.timeout(5000));if(error)throw dbError(error);return data}
  async function rowFor(submissionId,readerId){
    const {data,error}=await db.from('shadow_receipt_submissions_v1').select('submission_id,reader_id,author_id,conversation_id,campaign_id,staging_key,sealed_key,content_type,byte_size,state,expires_at,submitted_at,object_etag').eq('submission_id',submissionId).eq('reader_id',readerId).maybeSingle().abortSignal(AbortSignal.timeout(5000))
    if(error)throw dbError(error);if(!data)throw err('RECEIPT_NOT_FOUND',404);return data
  }
  async function begin(reader,body){
    fields(body,['submissionId','conversationId','campaignId','contentType','byteSize'])
    const readerId=id(reader),submissionId=id(body.submissionId),conversationId=id(body.conversationId),campaignId=id(body.campaignId)
    if(!TYPES.has(body.contentType)||!Number.isSafeInteger(body.byteSize)||body.byteSize<1||body.byteSize>3145728)throw err('RECEIPT_INVALID_IMAGE')
    const scope=await access.available({readerId,conversationId,campaignId})
    await rpc('shadow_receipt_reserve_v1',{p_submission_id:submissionId,p_reader_id:readerId,p_author_id:scope.authorId,p_conversation_id:conversationId,p_campaign_id:campaignId,p_content_type:body.contentType,p_byte_size:body.byteSize})
    const row=await rowFor(submissionId,readerId)
    if(row.state!=='upload_pending')throw err('RECEIPT_ALREADY_SUBMITTED',409)
    return r2.begin(row)
  }
  // Push is best-effort, only after the trusted database confirms submission.
  // The existing SQL notice claim deduplicates concurrent/repeated finish calls.
  function afterSubmission(result,submissionId,readerId){
    if(typeof notifySubmitted==='function' && result?.submissionId===submissionId &&
       ['awaiting_order','needs_review'].includes(result.status) &&
       Number.isFinite(Date.parse(result.submittedAt))){
      void Promise.resolve().then(()=>notifySubmitted({submissionId,readerId})).catch(()=>{
        console.warn('RECEIPT_CHAT_NOTICE_DISPATCH_FAILED')
      })
    }
    return result
  }
  async function finish(reader,body){
    fields(body,['submissionId','objectKey','ocr'])
    const readerId=id(reader),submissionId=id(body.submissionId)
    if(body.objectKey!==`payment-receipts/staging/${submissionId}`)throw err('RECEIPT_OBJECT_MISMATCH',409)
    fields(body.ocr,['fields','warnings','status','confidence','trusted'])
    fields(body.ocr.fields,['transactionId','reference','senderName','receiverName','currency','paymentTime','amountMinor'])
    if(Buffer.byteLength(JSON.stringify(body.ocr))>8192)throw err('RECEIPT_INVALID_OCR')
    const row=await rowFor(submissionId,readerId)
    // No active-stock recheck: a ticket issued before a campaign closes can still finish.
    if(await access.chat({readerId,conversationId:row.conversation_id})!==row.author_id)throw err('RECEIPT_ACCESS_DENIED',403)
    if(row.staging_key!==body.objectKey)throw err('RECEIPT_OBJECT_MISMATCH',409)
    if(row.state!=='upload_pending')return afterSubmission({submissionId,status:row.state,submittedAt:row.submitted_at},submissionId,readerId)
    if(!(Date.parse(row.expires_at)>now()))throw err('RECEIPT_TICKET_EXPIRED',409)
    const head=await r2.seal(row)
    // RPC independently validates/cleans the OCR; do not pass client trust flags.
    const result=await rpc('shadow_receipt_submit_v1',{p_submission_id:submissionId,p_reader_id:readerId,p_object_key:row.staging_key,p_sealed_key:row.sealed_key,p_verified_type:head.ContentType,p_verified_size:head.ContentLength,p_verified_etag:head.ETag,p_ocr:{fields:body.ocr.fields,warnings:body.ocr.warnings??[],trusted:false}})
    return afterSubmission(result,submissionId,readerId)
  }
  return {begin,finish}
}
