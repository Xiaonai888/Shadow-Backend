import { exactFields,validSeoSourceRevision } from './seoSourcePolicy.service.js'
export const SEO_SCHEDULER = Object.freeze({recoveryMs:15*60_000,continueMs:60_000,wakeMs:1000,rpcTimeoutMs:10_000})
const MODES = ['begin','reconcile','publish-full','publish-incremental']
const fail = () => {throw Error('SEO_SCHEDULER_INVALID_REPLY')}
export function validateSchedulerClaim(value) {
 if(exactFields(value,['status'])&&['busy','disabled','idle'].includes(value.status))return value
 if(exactFields(value,['status','mode'])&&value.status==='claimed'&&MODES.includes(value.mode))return value
 return fail()
}
export function schedulerOutcome(mode,value) {
 if(!MODES.includes(mode)||!value||typeof value.status!=='string')return fail()
 const status=value.status
 if(mode.startsWith('publish-')) {
  if(['published','unchanged'].includes(status)&&validSeoSourceRevision(value.ackRevision))return {outcome:'success',ack:value.ackRevision}
  if(status==='full_required'&&mode==='publish-incremental')return {outcome:'full_required',ack:null}
  if(['pending_drain','busy','conflict'].includes(status))return {outcome:'continue',ack:null}
 } else {
  if(mode==='begin'&&['started','in_progress'].includes(status))return {outcome:'continue',ack:null}
  if(mode==='reconcile'&&status==='done')return {outcome:'continue',ack:null}
  if(['budget','busy'].includes(status))return {outcome:'continue',ack:null}
 }
 return fail()
}
