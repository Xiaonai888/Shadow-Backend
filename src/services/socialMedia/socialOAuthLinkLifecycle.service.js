import {createHash} from 'node:crypto'
import {verifiedSocialOAuthContext} from './socialOAuthAdminFlow.service.js'

// Only invoke through authenticated Admin routes. OAuth writes remain authoritative.
// This service never modifies the underlying OAuth session or account tables.
const active = new Set(['pending','exchanging','review'])
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const digest = value => createHash('sha256').update(value).digest('hex')
async function safe(work){try{return await work()}catch{return null}}

export function createSocialOAuthLinkLifecycle({store,diagnostics,db}={}){
  if(!store?.status||!store?.approve||!store?.cancel||!diagnostics?.findByLink||!diagnostics?.record||!diagnostics?.setStatus||!db?.from)throw new TypeError('SOCIAL_LINK_LIFECYCLE_DEPENDENCIES')
  async function find(id){return safe(()=>diagnostics.findByLink(id))}
  async function mark(attempt,stage,status,source='backend',errorCode){
    if(!attempt)return false
    return await safe(()=>diagnostics.record(attempt.id,{stage,status,source,...(errorCode?{errorCode}:{})}))===true
  }
  async function finish(attempt,status){return !!attempt&&await safe(()=>diagnostics.setStatus(attempt.id,status))===true}
  async function approved(attempt,result){
    if(!attempt)return false
    // A skipped destination is not necessarily connected: import SQL can skip disabled/revoked rows.
    const outcome=result.saved>0?(result.skipped>0?'partial':'success'):'failed'
    await mark(attempt,'review_confirm','success','admin')
    await mark(attempt,'save_connections',outcome,'database',outcome==='failed'?'DIAGNOSTIC_STAGE_FAILED':undefined)
    return finish(attempt,outcome)
  }
  async function cancelled(attempt){
    await mark(attempt,'cancel_session','cancelled','admin')
    return finish(attempt,'cancelled')
  }
  async function recordActionError(req,id,error,action){
    // Do not look up attempts on unverified, invalid or foreign link IDs.
    const status=await safe(()=>store.status(req,id))
    if(!status||!active.has(status.status))return
    const attempt=await find(status.id)
    if(!attempt||attempt.platform!==status.provider)return
    if(action==='approve'&&status.status==='review'){
      const dbError=error?.code==='SOCIAL_LINK_DATABASE_FAILED'
      await mark(attempt,dbError?'save_connections':'review_confirm','failed',dbError?'database':'admin',dbError?'SOCIAL_LINK_DATABASE_FAILED':'DIAGNOSTIC_STAGE_FAILED')
    }else if(action==='cancel')await mark(attempt,'cancel_session','failed','admin','DIAGNOSTIC_STAGE_FAILED')
    // Retryable action failures must not mark the whole attempt terminal.
  }
  async function inspectExpired(req,id){
    // status RPC reports every expired row as "expired", even approved/cancelled rows.
    // Read only the actual state and aggregate result; never select staged tokens or state hashes.
    const {context}=verifiedSocialOAuthContext({admin:req?.admin,headers:req?.headers,body:{}},'facebook')
    if(typeof id!=='string'||!uuid.test(id))return null
    const q=await db.from('social_oauth_connection_links').select('id,provider,status,result,expires_at')
      .eq('id',id.toLowerCase()).eq('actor_id',context.actorId).eq('session_hash',digest(context.sessionBinding))
      .limit(1).abortSignal(AbortSignal.timeout(2000))
    if(q?.error||!Array.isArray(q?.data)||q.data.length!==1)return null
    return q.data[0]
  }
  return {
    async approve(req,id,keys){
      let result
      try{result=await store.approve(req,id,keys)}catch(error){await safe(()=>recordActionError(req,id,error,'approve'));throw error}
      // Successful RPC is owner-bound and idempotent; never claim UI refresh yet.
      await safe(async()=>approved(await find(id),result))
      return result
    },
    async cancel(req,id){
      let result
      try{result=await store.cancel(req,id)}catch(error){await safe(()=>recordActionError(req,id,error,'cancel'));throw error}
      await safe(async()=>cancelled(await find(id)))
      return result
    },
    async reconcile(req,id){
      // Explicit POST only. GET status remains read-only.
      const status=await store.status(req,id)
      const attempt=await find(status.id)
      if(!attempt||attempt.platform!==status.provider)return {reconciled:false,status:status.status}
      let state=status.status,result=status.result
      if(state==='expired'){
        const raw=await safe(()=>inspectExpired(req,status.id))
        // If the row was cleaned up, or its expiration changed, don't invent an outcome.
        if(!raw||raw.provider!==status.provider||Date.parse(raw.expires_at)!==Date.parse(status.expiresAt))return {reconciled:false,status:state}
        state=raw.status;result=raw.result
      }
      let reconciled=false
      if(state==='approved'&&Number.isInteger(result?.saved)&&Number.isInteger(result?.skipped)&&result.saved>=0&&result.skipped>=0&&result.saved+result.skipped<=200)reconciled=await approved(attempt,result)
      else if(state==='cancelled')reconciled=await cancelled(attempt)
      else if(state==='failed'){
        // Callback may already have recorded the exact failure; do not fabricate a stage.
        reconciled=await finish(attempt,'failed')
      }else if(status.status==='expired'&&active.has(state)){
        const stage=state==='pending'?'receive_callback':state==='review'?'review_confirm':'stage_connections'
        // Exchanging timeout does not prove that any individual provider call failed.
        if(state!=='exchanging')await mark(attempt,stage,'timeout','backend',state==='pending'?'OAUTH_CALLBACK_TIMEOUT':'DIAGNOSTIC_STAGE_TIMEOUT')
        reconciled=await finish(attempt,'timeout')
      }
      return {reconciled,status:status.status}
    }
  }
}
