// No image proxy, no financial mutations, no ABA details in author responses.
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const err=(code,statusCode=400)=>Object.assign(new Error(code),{code,statusCode})
const id=v=>{if(typeof v!=='string'||!UUID.test(v))throw err('RECEIPT_INVALID_ID');return v.toLowerCase()}
const adminId=v=>{if(typeof v!=='string'||!v.trim()||v.length>200)throw err('RECEIPT_ACCESS_DENIED',403);return v.trim()}
const TABLE='shadow_receipt_submissions_v1'
const SUMMARY='submission_id,reader_id,author_id,conversation_id,campaign_id,state,submitted_at'
const DETAIL=SUMMARY+',ocr_hint,staging_key,sealed_key,content_type,byte_size,object_etag'
export function createReceiptReview({db,r2,expectedOutlet=''}){
  async function read(q){const {data,error}=await q.abortSignal(AbortSignal.timeout(5000));if(error)throw err('RECEIPT_REVIEW_UNAVAILABLE',503);return data}
  async function authorScope(actor,conversation){
    const user=id(actor),chat=id(conversation)
    const c=await read(db.from('chat_conversations').select('id,author_page_id,conversation_type,is_group').eq('id',chat).maybeSingle())
    if(!c||c.conversation_type!=='reader_author'||c.is_group!==false||!UUID.test(c.author_page_id??''))throw err('RECEIPT_NOT_FOUND',404)
    const [owner,participant]=await Promise.all([
      read(db.from('author_pages').select('id').eq('id',c.author_page_id).eq('user_id',user).eq('status','active').maybeSingle()),
      read(db.from('chat_participants').select('user_id').eq('conversation_id',chat).eq('user_id',user).eq('participant_role','author').is('deleted_at',null).maybeSingle())
    ])
    if(!owner||!participant)throw err('RECEIPT_NOT_FOUND',404)
    return {chat,author:owner.id}
  }
  const base=(fields)=>db.from(TABLE).select(fields).neq('state','upload_pending')
  function pageOffset(page){if(!Number.isSafeInteger(page)||page<1||page>1000)throw err('RECEIPT_INVALID_PAGE');return (page-1)*10}
  async function list(q,page){const offset=pageOffset(page);const rows=await read(q.order('submitted_at',{ascending:false}).order('submission_id',{ascending:false}).range(offset,offset+10));return {items:rows.slice(0,10),hasMore:rows.length>10,page}}
  async function detailRow(q,submission){const row=await read(q.eq('submission_id',id(submission)).maybeSingle());if(!row)throw err('RECEIPT_NOT_FOUND',404);return row}
  function safe(row){const {staging_key,sealed_key,object_etag,...result}=row;return result}
  async function adminList(actor,page){adminId(actor);return list(base(SUMMARY),page)}
  async function adminDetail(actor,submission){
    adminId(actor);const row=await detailRow(base(DETAIL),submission)
    const [match,audit]=await Promise.all([
      read(db.rpc('shadow_receipt_match_aba_v1',{p_submission_id:row.submission_id,p_expected_outlet:typeof expectedOutlet==='string'&&expectedOutlet.trim()?expectedOutlet.trim():null})),
      read(db.from('shadow_receipt_review_audit_v1').select('review_id,admin_id,decision,note,created_at').eq('submission_id',row.submission_id).order('review_id',{ascending:false}).limit(10))
    ])
    return {receipt:safe(row),match:{...match,canAutoApprove:false},audit,paymentApproved:false}
  }
  async function adminImage(actor,submission){adminId(actor);const row=await detailRow(base(DETAIL),submission);return {imageUrl:await r2().readUrl(row),expiresIn:60}}
  async function adminReview(actor,submission,body){
    const staff=adminId(actor);const key=id(submission)
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['decision','note'].includes(k))||!['reviewed','needs_followup'].includes(body.decision)||typeof body.note!=='string'||!body.note.trim()||body.note.trim().length>1000)throw err('RECEIPT_INVALID_REVIEW')
    const {data,error}=await db.rpc('shadow_receipt_record_review_v1',{p_submission_id:key,p_admin_id:staff,p_decision:body.decision,p_note:body.note.trim()}).abortSignal(AbortSignal.timeout(5000))
    if(error)throw error.message==='RECEIPT_NOT_FOUND'?err('RECEIPT_NOT_FOUND',404):err('RECEIPT_REVIEW_UNAVAILABLE',503)
    return {...data,paymentApproved:false}
  }
  async function authorList(actor,conversation,page){const s=await authorScope(actor,conversation);return list(base(SUMMARY).eq('author_id',s.author).eq('conversation_id',s.chat),page)}
  async function authorDetail(actor,conversation,submission){const s=await authorScope(actor,conversation);const row=await detailRow(base(DETAIL).eq('author_id',s.author).eq('conversation_id',s.chat),submission);return {receipt:safe(row),paymentApproved:false}}
  async function authorImage(actor,conversation,submission){const s=await authorScope(actor,conversation);const row=await detailRow(base(DETAIL).eq('author_id',s.author).eq('conversation_id',s.chat),submission);return {imageUrl:await r2().readUrl(row),expiresIn:60}}
  // Historical evidence is scoped to its submitting reader, even if the campaign
  // is now closed. Neither reader nor author can query the bank ledger.
  async function readerScope(actor,conversation){
    const user=id(actor),chat=id(conversation)
    const c=await read(db.from('chat_conversations').select('id,author_page_id,conversation_type,is_group').eq('id',chat).maybeSingle())
    if(!c||c.conversation_type!=='reader_author'||c.is_group!==false||!UUID.test(c.author_page_id??''))throw err('RECEIPT_NOT_FOUND',404)
    const participant=await read(db.from('chat_participants').select('user_id').eq('conversation_id',chat).eq('user_id',user).eq('participant_role','reader').is('deleted_at',null).maybeSingle())
    if(!participant)throw err('RECEIPT_NOT_FOUND',404)
    return {chat,user,author:c.author_page_id}
  }
  async function readerList(actor,conversation,page){const s=await readerScope(actor,conversation);return list(base(SUMMARY).eq('reader_id',s.user).eq('author_id',s.author).eq('conversation_id',s.chat),page)}
  async function readerDetail(actor,conversation,submission){const s=await readerScope(actor,conversation);const row=await detailRow(base(DETAIL).eq('reader_id',s.user).eq('author_id',s.author).eq('conversation_id',s.chat),submission);return {receipt:safe(row),paymentApproved:false}}
  async function readerImage(actor,conversation,submission){const s=await readerScope(actor,conversation);const row=await detailRow(base(DETAIL).eq('reader_id',s.user).eq('author_id',s.author).eq('conversation_id',s.chat),submission);return {imageUrl:await r2().readUrl(row),expiresIn:60}}
  return {adminList,adminDetail,adminImage,adminReview,authorList,authorDetail,authorImage,readerList,readerDetail,readerImage}
}
