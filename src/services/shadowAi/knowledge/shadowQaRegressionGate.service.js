import { shadowAiError } from '../shadowAiPolicy.js'
import { normalizeShadowQaSnapshot } from './shadowQaKnowledge.js'
import { normalizeShadowQaEvaluation } from './shadowQaEvaluation.js'

const invalid=()=>shadowAiError('SHADOW_AI_QA_INVALID','Invalid Q&A publish request',400)
const conflict=()=>shadowAiError('SHADOW_AI_QA_CONFLICT','Knowledge changed. Refresh and review again.',409)
const unavailable=()=>shadowAiError('SHADOW_AI_QA_GATE_UNAVAILABLE','Approved regression dataset is unavailable',503)
const rejected=()=>shadowAiError('SHADOW_AI_QA_REGRESSION','Candidate failed regression testing',409)
const version=v=>Number.isInteger(v)&&v>=1&&v<2147483647
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
export function createShadowQaRegressionGate({qaAdmin,playground,loadApprovedCases}={}){
  if(!['read','publish','rollback'].every(k=>typeof qaAdmin?.[k]==='function')||typeof playground?.regression!=='function'||typeof loadApprovedCases!=='function')throw new TypeError('Regression gate dependencies required')
  let active=false
  async function run(adminId,input,rollback){
    if(typeof adminId!=='string'||!adminId.trim()||adminId.trim().length>128||!exact(input,rollback?['expected_version','source_version']:['expected_version','entries'])||!version(input.expected_version)||rollback&&(!version(input.source_version)||input.source_version>=input.expected_version))throw invalid()
    const expected=input.expected_version,source=rollback?input.source_version:null
    const proposed=rollback?null:normalizeShadowQaSnapshot(input.entries)
    if(active)throw shadowAiError('SHADOW_AI_QA_BUSY','Knowledge review is busy',429)
    active=true
    try{
      const baseline=await qaAdmin.read()
      if(baseline.version!==expected)throw conflict()
      const entries=rollback?normalizeShadowQaSnapshot((await qaAdmin.read(source)).entries):proposed
      let cases
      try{cases=structuredClone(await loadApprovedCases());const normalized=normalizeShadowQaEvaluation(cases);if(!normalized.some(c=>c.critical))throw unavailable()}catch{throw unavailable()}
      const report=await playground.regression({cases,baseline:{version:expected,entries:baseline.entries},candidate:{version:expected+1,entries}})
      if(report?.gate?.passed!==true||report.baseline_version!==expected||report.candidate_version!==expected+1)throw rejected()
      const result=rollback?await qaAdmin.rollback(adminId,{expected_version:expected,source_version:source}):await qaAdmin.publish(adminId,{expected_version:expected,entries})
      return {...result,regression:{passed:true,case_count:cases.length,baseline:report.gate.baseline,candidate:report.gate.candidate}}
    }finally{active=false}
  }
  return Object.freeze({publish:(id,input)=>run(id,input,false),rollback:(id,input)=>run(id,input,true)})
}
