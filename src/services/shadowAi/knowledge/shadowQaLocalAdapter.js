import { createShadowLocalDictionary } from '../local/shadowLocalDictionary.js'
import { shadowMatchKey } from '../local/shadowLocalText.js'
import { shadowAiError } from '../shadowAiPolicy.js'
import { normalizeShadowQaQuestion } from './shadowQaAnswer.js'
import { SHADOW_QA_LIVE_TOPICS } from './shadowQaKnowledge.js'

const unavailable=()=>shadowAiError('SHADOW_AI_QA_UNAVAILABLE','Local question interpreter is unavailable',503)
const blocked=()=>({kind:'blocked',allow_knowledge:false})
const unknown=()=>({kind:'unknown',allow_knowledge:true})
const dictionary=createShadowLocalDictionary()
const topics=new Set(SHADOW_QA_LIVE_TOPICS)
function inputFor(message){
  return {message,current_draft:{items:[]},requirements:[],catalog:{books:[{id:'11111111-1111-4111-8111-111111111111',title:'Moon',editions:['standard','limited']}],delivery_companies:[{key:'jnt',name:'J&T'}],signature_enabled:true}}
}
function looksLikeBooking(question){
  const key=shadowMatchKey(question)
  if(/[\r\n:：៖;]/u.test(question)||/^\+?[0-9\s()-]+$/u.test(key))return true
  return dictionary.aliases('bookingPrefixes').some(prefix=>key===prefix||key.startsWith(prefix+' ')||(/[\u1780-\u17ff]/u.test(prefix)&&key.startsWith(prefix)))
}
export function createShadowQaLocalAdapter({understandReader}={}){
  if(typeof understandReader!=='function')throw new TypeError('Existing local reader interpreter required')
  return function localAnswer(input){
    const {scope,question}=normalizeShadowQaQuestion(input)
    if(scope!=='preorder')return unknown()
    const parsed=understandReader(inputFor(question),dictionary,null)
    if(!parsed||typeof parsed!=='object'||!['question','booking','unclear','unrelated'].includes(parsed.intent))throw unavailable()
    if(parsed.intent==='question'){
      if(!topics.has(parsed.question)||Object.entries(parsed).some(([key,value])=>key!=='intent'&&key!=='question'&&value!==null))throw unavailable()
      return {kind:'live',live_topic:parsed.question,allow_knowledge:false}
    }
    if(parsed.intent!=='unclear')return blocked()
    if(Object.entries(parsed).some(([key,value])=>key!=='intent'&&value!==null))throw unavailable()
    return looksLikeBooking(question)?blocked():unknown()
  }
}
