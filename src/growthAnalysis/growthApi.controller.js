import {
  growthHttpError, parsePeriodQuery, parseDayQuery, parseLimitQuery,
  parseProposal, parseActionId, parseDecision, parseNote, parseEmptyBody,
} from './growthApiValidation.js'

// Only make handlers from a trusted, server-created runtime. No DB on import.
export function createGrowthApiHandlers({runtime,clock=Date.now,logger=console}={}) {
  if (!runtime || typeof runtime.report!=='function' || !runtime.actions)
    throw new TypeError('GROWTH_RUNTIME_REQUIRED')
  const handle=operation=>async (req,res)=>{
    res.set('Cache-Control','private, no-store')
    try {
      const data=await operation(req,res)
      if (!res.headersSent) return res.status(200).json({ok:true,data})
    } catch (error) {
      const result=growthHttpError(error)
      if(result.status>=500) logger.error?.('[GROWTH_API_ERROR]',{
        stage:result.body.stage,code:result.body.code,
        db_code:result.body.db_code??null,
        trace_id:typeof req.shadowTraceId==='string'?req.shadowTraceId.slice(0,64):null,
      })
      if(!res.headersSent) return res.status(result.status).json(result.body)
    }
  }
  const report=handle(req=>{const {period,end}=parsePeriodQuery(req.query,clock);return runtime.report(period,end)})
  const advisor=handle(req=>{const {period,end}=parsePeriodQuery(req.query,clock);return runtime.advisor(period,end)})
  const exportReport=handle(async req=>{
    const {period,end}=parsePeriodQuery(req.query,clock)
    const value=await runtime.report(period,end)
    const json=runtime.exportReport(value)
    if(typeof json!=='string'||json.length>100_000) throw Error('GROWTH_EXPORT_INVALID')
    return JSON.parse(json)
  })
  const readerRetention=handle(req=>runtime.retention.measure(parseDayQuery(req.query,clock)))
  const memory=handle(req=>runtime.memory(parseLimitQuery(req.query)))
  const listActions=handle(req=>runtime.actions.list({admin:req.admin,limit:parseLimitQuery(req.query)}))
  const getAction=handle(req=>runtime.actions.get({id:parseActionId(req.params),admin:req.admin}))
  const propose=handle(req=>runtime.propose(parseProposal(req.body)))
  const decide=handle(req=>runtime.actions.decide({id:parseActionId(req.params),admin:req.admin,...parseDecision(req.body)}))
  const begin=handle(req=>{parseEmptyBody(req.body);return runtime.actions.begin({id:parseActionId(req.params),admin:req.admin})})
  const submit=handle(req=>{parseEmptyBody(req.body);return runtime.actions.submitForVerification({id:parseActionId(req.params),admin:req.admin})})
  const verify=handle(req=>{parseEmptyBody(req.body);return runtime.actions.recordVerification({id:parseActionId(req.params),admin:req.admin})})
  const close=handle(req=>runtime.actions.close({id:parseActionId(req.params),admin:req.admin,note:parseNote(req.body,{required:true})}))
  const cancel=handle(req=>runtime.actions.cancel({id:parseActionId(req.params),admin:req.admin,note:parseNote(req.body,{required:true})}))
  return Object.freeze({report,advisor,exportReport,readerRetention,memory,
    listActions,getAction,propose,decide,begin,submit,verify,close,cancel})
}
