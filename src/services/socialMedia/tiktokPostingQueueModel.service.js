import {buildTikTokDraftMedia,tikTokDraftDigest} from './tiktokPostingMedia.service.js'
export const TIKTOK_JOB_STATES=Object.freeze(['queued','uploading','processing','awaiting_user','published','failed','needs_review','cancelled'])
export const isTikTokJobId=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
export const isTikTokPublishId=v=>typeof v==='string'&&/^[A-Za-z0-9_.~-]{1,64}$/.test(v)
export const safeTikTokCode=v=>typeof v==='string'&&/^[A-Za-z0-9_]{1,100}$/.test(v)?v:null
export const validTikTokJobDate=v=>typeof v==='string'&&v.length<=64&&Number.isFinite(Date.parse(v))
export const tikTokQueueError=code=>Object.assign(new Error(code),{code})
const fail=code=>{throw tikTokQueueError(code)}
export function buildApprovedTikTokJob(input,{publicUrl,clock=Date.now}={}){
  const {accountId,requestId,actorId,sourceId,sourceRevision,content,approvedDigest}=input??{}
  if(![accountId,requestId,sourceId].every(isTikTokJobId)||typeof actorId!=='string'||!actorId.trim()||actorId.length>128||!validTikTokJobDate(sourceRevision))fail('SOCIAL_TIKTOK_QUEUE_INPUT_INVALID')
  const media=buildTikTokDraftMedia(content,{publicUrl}),digest=tikTokDraftDigest(accountId,media),now=clock()
  if(!Number.isFinite(now)||now<0)fail('SOCIAL_TIKTOK_QUEUE_CLOCK_INVALID')
  if(approvedDigest!==digest)fail('SOCIAL_TIKTOK_EXPLICIT_APPROVAL_REQUIRED')
  return {account_id:accountId,request_id:requestId,actor_id:actorId,source_id:sourceId,source_revision:sourceRevision,source:media.source,language:media.language,media,approved_digest:digest,approved_at:new Date(now).toISOString()}
}
export function validateClaimedTikTokJob(row,{publicUrl}={}){
  if(!row||![row.id,row.account_id,row.lease_id,row.source_id].every(isTikTokJobId)||!['upload','status'].includes(row.phase)||!validTikTokJobDate(row.lease_until)||!validTikTokJobDate(row.source_revision)||!validTikTokJobDate(row.approved_at)||!validTikTokJobDate(row.expires_at)||!Number.isInteger(row.poll_attempts)||row.poll_attempts<0||row.poll_attempts>500)fail('SOCIAL_TIKTOK_QUEUE_CLAIM_INVALID')
  if(row.phase==='upload'){
    const media=buildTikTokDraftMedia(row.media,{publicUrl})
    if(row.publish_id!==null||row.status!=='uploading'||row.approved_digest!==tikTokDraftDigest(row.account_id,media)||media.source!==row.source||media.language!==row.language)fail('SOCIAL_TIKTOK_QUEUE_CLAIM_INVALID')
    return {...row,media}
  }
  if(!isTikTokPublishId(row.publish_id)||!['processing','awaiting_user'].includes(row.status))fail('SOCIAL_TIKTOK_QUEUE_CLAIM_INVALID')
  return row
}
export function tikTokPollDelay(state,attempt){
  if(state==='awaiting_user')return 900
  return Math.min(300,30*2**Math.min(4,Math.max(0,attempt)))
}
