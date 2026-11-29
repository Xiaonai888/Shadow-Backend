import { SHADOW_QA_LIMITS, shadowQaQuestionKey } from './shadowQaKnowledge.js'
import { shadowAiError } from '../shadowAiPolicy.js'

export const SHADOW_QA_WORD_LIMITS=Object.freeze({bytes:160000,pairs:50,fileBytes:2097152})
const unsafe=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u
const label=/^\s*(Q|Question|សំណួរ|សំនួរ|问题|問題|質問|질문|A|Answer|ចម្លើយ|ចំលើយ|答案|回答|답변)\s*[:：៖]\s*(.*)$/iu
const questions=new Set(['q','question','សំណួរ','សំនួរ','问题','問題','質問','질문'])
const invalid=line=>Object.assign(shadowAiError('SHADOW_AI_QA_WORD_INVALID','Word Q&A format or limit is invalid',422),{line})
export function parseShadowQaWordText(text){
  if(typeof text!=='string'||!text.trim()||Buffer.byteLength(text,'utf8')>SHADOW_QA_WORD_LIMITS.bytes||unsafe.test(text))throw invalid(1)
  const lines=text.replace(/^\ufeff/u,'').replace(/\r\n?/gu,'\n').split('\n')
  const pairs=[]
  let current=null,answerStarted=false
  function finish(){
    if(!current)return
    const question=current.question.join('\n').trim(),answer=current.answer.join('\n').trim()
    if(!answerStarted||!question||question.length>SHADOW_QA_LIMITS.question||!answer||answer.length>SHADOW_QA_LIMITS.answer||!/[\p{L}\p{N}]/u.test(answer)||pairs.length>=SHADOW_QA_WORD_LIMITS.pairs)throw invalid(current.line)
    try{if(!shadowQaQuestionKey(question))throw invalid(current.line)}catch{throw invalid(current.line)}
    pairs.push({question,answer,line:current.line})
  }
  for(let i=0;i<lines.length;i++){
    const line=lines[i],match=label.exec(line)
    if(match){
      if(questions.has(match[1].toLowerCase())){
        finish();current={question:[match[2]],answer:[],line:i+1};answerStarted=false
      }else{
        if(!current||answerStarted)throw invalid(i+1)
        answerStarted=true;current.answer.push(match[2])
      }
    }else if(current){
      const target=answerStarted?current.answer:current.question
      target.push(line)
    }else if(line.trim())throw invalid(i+1)
  }
  finish()
  if(!pairs.length)throw invalid(1)
  return pairs
}
