// Read-only HTTP smoke tests. Explicit invocation only; no timers or startup hooks.
// SEARCH_SMOKE_BASE_URL=http://127.0.0.1:10000 node scripts/smartSearchSmoke.mjs --local=off
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'

const TITLE='កំពូលអ្នកកប់សព'
const TYPO='កំពូលអ្នកកបសព'
const STORY_ID='c67d0188-fc2e-433b-a960-858cc3883028'
const modes=new Set(['off','on','skip'])
const routes=[
  {name:'story',path:'/api/public/stories',key:'search',params:{language:'Khmer',sort:'updated',limit:'10'}},
  {name:'genre',path:'/api/public/stories',key:'search',params:{language:'Khmer',sort:'updated',limit:'9',genre_pagination:'1',genre_compact:'1'}},
  {name:'discover',path:'/api/discover-search',key:'q',params:{language:'Khmer',type:'stories',limit:'20'}},
]
function storyRows(route,body){return route.name==='discover'?body?.sections?.stories:body?.stories}
function hasStory(route,body){return storyRows(route,body)?.some(row=>String(row?.id)===STORY_ID)===true}
export async function runSmartSearchSmoke({baseUrl,local='off',fetchImpl=globalThis.fetch,timeoutMs=12000}={}){
  if(!modes.has(local)||typeof fetchImpl!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<1)throw new TypeError('Invalid smoke configuration')
  const base=new URL(baseUrl)
  if(!['https:','http:'].includes(base.protocol)||base.username||base.password||base.search||base.hash||base.pathname!=='/')throw new TypeError('Provide a plain API origin')
  const checks=[]
  let requests=0
  async function read(route,keyword,extra={}){
    const url=new URL(route.path,base)
    url.search=new URLSearchParams({...route.params,[route.key]:keyword,...extra}).toString()
    requests++
    const start=performance.now()
    try{
      const response=await fetchImpl(url.toString(),{method:'GET',redirect:'error',headers:{Accept:'application/json'},signal:AbortSignal.timeout(timeoutMs)})
      if(!response.ok)return {reason:`HTTP_${response.status}`,ms:Math.round(performance.now()-start)}
      const body=await response.json()
      if(body?.ok!==true||!Array.isArray(storyRows(route,body)))return {reason:'INVALID_RESPONSE',ms:Math.round(performance.now()-start)}
      return {body,ms:Math.round(performance.now()-start)}
    }catch{return {reason:'NETWORK_OR_INVALID_JSON',ms:Math.round(performance.now()-start)}}
  }
  function record(name,answer,ok,reason){checks.push({name,status:ok?'PASS':'FAIL',ms:answer.ms,reason:answer.reason||reason})}
  for(const route of routes){
    for(const [label,keyword] of [['exact',TITLE],['typo',TYPO]]){
      const answer=await read(route,keyword)
      const ok=Boolean(answer.body&&hasStory(route,answer.body)&&!Object.hasOwn(answer.body,'search_correction_candidate'))
      record(`${route.name}:${label}`,answer,ok,ok?'TARGET_FOUND_NO_HINT':'TARGET_MISSING_OR_UNEXPECTED_HINT')
    }
    if(local==='skip')continue
    const phrase=`រកចំណងជើង ${TITLE}`
    const typing=await read(route,phrase)
    const typingOk=Boolean(typing.body&&!Object.hasOwn(typing.body,'search_correction_candidate'))
    record(`${route.name}:typing`,typing,typingOk,typingOk?'NO_HINT':'UNEXPECTED_HINT')
    const submitted=await read(route,phrase,{search_submit:'1'})
    const body=submitted.body
    if(!body){record(`${route.name}:submit`,submitted,false,'REQUEST_FAILED');continue}
    const hint=body.search_correction_candidate
    if(local==='off'){
      record(`${route.name}:submit`,submitted,!Object.hasOwn(body,'search_correction_candidate'),'EXPECTED_DISABLED')
    }else if(hasStory(route,body)&&!Object.hasOwn(body,'search_correction_candidate')){
      checks.push({name:`${route.name}:submit`,status:'SKIP',ms:submitted.ms,reason:'NORMAL_SEARCH_ALREADY_FOUND_TARGET; FALLBACK_NOT_EXERCISED'})
    }else if(hint===TITLE&&storyRows(route,body).length===0){
      record(`${route.name}:submit`,submitted,true,'CANDIDATE_FOUND')
      const verification=await read(route,hint,{search_learn_from:phrase})
      const ok=Boolean(verification.body&&hasStory(route,verification.body)&&!Object.hasOwn(verification.body,'search_correction_candidate'))
      record(`${route.name}:verification`,verification,ok,ok?'VERIFIED_TARGET':'VERIFICATION_FAILED')
    }else if(storyRows(route,body).length>0&&!Object.hasOwn(body,'search_correction_candidate')){
      checks.push({name:`${route.name}:submit`,status:'SKIP',ms:submitted.ms,reason:'OTHER_NORMAL_RESULTS; FALLBACK_NOT_EXERCISED'})
    }else{
      record(`${route.name}:submit`,submitted,false,'EXPECTED_LOCAL_CANDIDATE_NOT_FOUND')
    }
  }
  // Reproduce the original long-query failure without expecting a guest to
  // see an adult-only story. The response must still be successful and safe.
  if(local!=='skip'){
    const route=routes[2]
    const answer=await read(route,'រកចំណងជើង កម្មសិទ្ធិអាល់ដូស៍')
    const adultId='4c80648d-092e-40d3-84cf-c1ab125d6b28'
    const rows=[...(storyRows(route,answer.body)||[]),...(answer.body?.sections?.other_language_stories||[])]
    const ok=Boolean(answer.body&&!rows.some(row=>String(row?.id)===adultId)&&!Object.hasOwn(answer.body,'search_correction_candidate'))
    record('discover:long_query_guest',answer,ok,ok?'VALID_RESPONSE_ADULT_HIDDEN':'LONG_QUERY_FAILED_OR_ADULT_VISIBLE')
  }
  // Quick modes may legitimately have zero results for this particular title.
  for(const mode of ['wait_free','fully_free','completed']){
    const route={...routes[1],params:{...routes[1].params,genre_filter:mode}}
    const answer=await read(route,TYPO)
    const ok=Boolean(answer.body&&answer.body.pagination&&typeof answer.body.pagination.has_more==='boolean'&&!Object.hasOwn(answer.body,'search_correction_candidate'))
    record(`genre:${mode}:contract`,answer,ok,ok?'VALID_PAGINATION; MEMBERSHIP_NOT_ASSERTED':'INVALID_QUICK_FILTER_RESPONSE')
  }
  return {ok:checks.every(check=>check.status!=='FAIL'),requests,local,checks}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const argument=process.argv.slice(2).find(a=>a.startsWith('--local='))
    const result=await runSmartSearchSmoke({baseUrl:process.env.SEARCH_SMOKE_BASE_URL,local:argument?.slice(8)||'off'})
    console.log(JSON.stringify(result,null,2));process.exitCode=result.ok?0:1
  }catch(error){console.error('SMART_SEARCH_SMOKE_CONFIGURATION_ERROR:',error.message);process.exitCode=1}
}
