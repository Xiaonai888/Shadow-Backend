// Independent of AI flags, model availability and conversation draft state.
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const fail=(code,statusCode)=>Object.assign(new Error(code),{code,statusCode})
const PAGE=10
export function createReceiptCampaigns({db,access,now=Date.now}) {
  return async function list({readerId,conversationId,offset=0}) {
    if(!UUID.test(readerId??'')||!UUID.test(conversationId??'')||!Number.isSafeInteger(offset)||offset<0||offset>1000||offset%PAGE)throw fail('RECEIPT_INVALID_ID',400)
    const authorId=await access.chat({readerId,conversationId})
    const stamp=new Date(now()).toISOString()
    const {data,error}=await db.from('author_preorder_campaigns').select('id,title,close_at').eq('author_page_id',authorId).eq('status','active').not('published_at','is',null).lte('open_at',stamp).gt('close_at',stamp).order('id',{ascending:true}).range(offset,offset+PAGE).abortSignal(AbortSignal.timeout(5000))
    if(error||!Array.isArray(data))throw fail('RECEIPT_ACCESS_UNAVAILABLE',503)
    const campaigns=(await Promise.all(data.slice(0,PAGE).map(async row=>{
      if(!UUID.test(row.id??'')||typeof row.title!=='string'||!(Date.parse(row.close_at)>now()))return null
      try {await access.available({readerId,conversationId,campaignId:row.id})}
      catch(e){if(e?.code==='RECEIPT_CAMPAIGN_UNAVAILABLE')return null;throw e}
      return {id:row.id,title:row.title.slice(0,300),close_at:row.close_at}
    }))).filter(Boolean)
    return {conversation_id:conversationId,campaigns,next_offset:data.length>PAGE&&offset<1000?offset+PAGE:null}
  }
}
