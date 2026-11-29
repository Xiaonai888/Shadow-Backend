import { generateAcademyQuestion, ACADEMY_QUESTION_LIMITS } from './shadowAcademyQuestionGenerator.js'

export const ACADEMY_GEMINI_LIMITS=Object.freeze({maxOutputTokens:8192,maxRequestBytes:16000,maxResponseBytes:196608})
const invalid=()=>new TypeError('Invalid Academy teacher batch')
const string={type:'STRING'}
const strings=(minItems,maxItems)=>({type:'ARRAY',items:string,minItems,maxItems})
function lessonSchema(ids){
  return {type:'OBJECT',properties:{objective_id:{type:'STRING',enum:ids},intent:string,decision_rules:strings(1,6),response_patterns:strings(2,4),common_mistakes:strings(1,4),restrictions:strings(1,4),practice:{type:'OBJECT',properties:{question:string,expected_behaviors:strings(1,5)},required:['question','expected_behaviors']}},required:['objective_id','intent','decision_rules','response_patterns','common_mistakes','restrictions','practice']}
}
export function buildAcademyGeminiBatch({questions}={}){
  if(!Array.isArray(questions)||questions.length<1||questions.length>ACADEMY_QUESTION_LIMITS.batch)throw invalid()
  const seen=new Set(),canonical=questions.map(row=>{
    if(!row||typeof row!=='object')throw invalid()
    let expected
    try{expected=generateAcademyQuestion(row.objective_id)}catch{throw invalid()}
    if(seen.has(expected.objective_id)||Object.keys(expected).some(key=>row[key]!==expected[key]))throw invalid()
    seen.add(expected.objective_id)
    return {objective_id:expected.objective_id,question:expected.question}
  })
  const objectiveIds=canonical.map(row=>row.objective_id)
  const body={systemInstruction:{parts:[{text:'Teach reusable general reading-platform assistant skills, not book pre-order logic. Return only the structured lessons. Use synthetic examples and fictional situations only. Never request or infer personal data, credentials, payment details, real story content or actual Shadow business rules. Do not output executable code, tools, SQL, or instructions to change platform behavior. Each lesson must include concise intent, decision rules, at least two distinct adaptable response patterns, common mistakes, restrictions, and a new synthetic practice question with expected observable behaviors. Write explanations in English; use the language appropriate to a language-learning example. Prefer grounded answers, spoiler protection, access controls, and appropriate uncertainty. Omit a lesson if you cannot teach it safely or fit it within the response limit. Aim for compact lessons; do not repeat the supplied question as the practice question.'}]},contents:[{role:'user',parts:[{text:JSON.stringify({scope:'general_intelligence',questions:canonical})}]}],generationConfig:{candidateCount:1,temperature:0.2,maxOutputTokens:ACADEMY_GEMINI_LIMITS.maxOutputTokens,responseMimeType:'application/json',responseSchema:{type:'OBJECT',properties:{lessons:{type:'ARRAY',items:lessonSchema(objectiveIds),maxItems:objectiveIds.length}},required:['lessons']}}}
  if(Buffer.byteLength(JSON.stringify(body),'utf8')>ACADEMY_GEMINI_LIMITS.maxRequestBytes)throw invalid()
  return {body,objectiveIds}
}
