const supported=new Set(['km','en','zh','ja','ko'])
const count=(text,pattern)=>(text.match(pattern)||[]).length
export function detectChatLanguage(text,fallback='km'){
  const safe=supported.has(fallback)?fallback:'km'
  if(typeof text!=='string')return safe
  const value=text.normalize('NFKC').replace(/https?:\/\/\S+|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/giu,' ')
  const km=count(value,/\p{Script=Khmer}/gu),latin=count(value,/\p{Script=Latin}/gu),han=count(value,/\p{Script=Han}/gu),kana=count(value,/[\p{Script=Hiragana}\p{Script=Katakana}]/gu),ko=count(value,/\p{Script=Hangul}/gu)
  if(km>=2&&km>=Math.max(kana,ko,han,latin*.5))return 'km'
  if(ko>0&&ko>=Math.max(km,latin*.5,kana))return 'ko'
  if(kana>0&&kana+han>=Math.max(km,latin*.5))return 'ja'
  if(han>0&&han>=Math.max(km,latin*.5))return safe==='ja'?'ja':'zh'
  if(latin>0)return 'en'
  if(km>0)return 'km'
  return safe
}
const languageNames={english:'en',khmer:'km',chinese:'zh',japanese:'ja',korean:'ko','ខ្មែរ':'km','អង់គ្លេស':'en','ចិន':'zh','ជប៉ុន':'ja','កូរ៉េ':'ko'}
const namesEn='(?:english|khmer|chinese|japanese|korean)',namesKm='(?:ខ្មែរ|អង់គ្លេស|ចិន|ជប៉ុន|កូរ៉េ)'
const changeEn=new RegExp(`^(?:(?:can|could|shall) we (?:speak|talk|chat|continue)(?: in)? (${namesEn})|(?:please )?(?:speak|talk|chat|reply|answer|continue|switch)(?: (?:in|to|with me in))? (${namesEn})(?: please| from now on)?|(${namesEn}) please|(?:can|could|would) you (?:please )?(?:reply|answer|continue|switch)(?: in| to)? (${namesEn}))$`,'iu')
const changeKm=new RegExp(`^(?:សូម|ជួយ|ចង់ឱ្យអ្នក|ខ្ញុំចង់ឱ្យអ្នក|តោះ|អ្នកអាច)?(?:និយាយ|ឆ្លើយ|បន្ត|ជជែក|សន្ទនា|ប្តូរ|ប្ដូរ)(?:ជាមួយខ្ញុំ)?(?:ទៅ|ជា)?(?:ភាសា)?(${namesKm})(?:បានទេ|ផង|ម្តង|ម្ដង|ទៅ|ចាប់ពីពេលនេះ)?$`,'u')
export function requestedChatLanguage(text){
  if(typeof text!=='string')return null
  const value=text.normalize('NFKC').trim().replace(/[?？!！.。។]+$/u,'').trim().replace(/\s+/gu,' ')
  const match=changeEn.exec(value)||changeKm.exec(value.replace(/\s+/gu,''))
  return match?languageNames[match.slice(1).find(Boolean).toLowerCase()]||null:null
}
export function resolveChatSettings(settings,text,lastLanguage='km'){
  const requested=settings.scope==='general'&&settings.mode!=='preorder_simulation'?requestedChatLanguage(text):null
  return {...settings,language:requested||(settings.language==='auto'?detectChatLanguage(text,lastLanguage):settings.language)}
}
const prefix=/^(?:remember\s+(?:this|that)|remember|សូមចងចាំ(?:ព័ត៌មាននេះ)?|ចងចាំ(?:ព័ត៌មាននេះ)?|សូមកត់ត្រា|កត់ត្រា)\s*[:៖]\s*/iu
const suffix=/(?:[។.!]\s*|\n+)(?:សូមចងចាំ(?:ព័ត៌មាននេះ)?(?:ទុកសម្រាប់ឆ្លើយនៅពេលក្រោយ)?|សូមកត់ត្រា(?:ព័ត៌មាននេះ)?|please remember (?:this|that)(?: for future answers)?)[។.!\s]*$/iu
export function readTeachInstruction(text,messages){
  const value=String(text||'').trim()
  const head=prefix.exec(value),tail=head?null:suffix.exec(value)
  if(!head&&!tail)return null
  const answer=(head?value.slice(head[0].length):value.slice(0,tail.index+1)).trim()
  const assistant=messages.at(-1),question=messages.at(-2)
  if(assistant?.role!=='assistant'||question?.role!=='user'||['live','blocked'].includes(assistant.kind)||!question.text||!answer||answer.length>2000||question.text.length>240)return {error:'Use Teach AI on a valid informational question (up to 240 characters). Include the corrected answer after Remember: or សូមចងចាំ៖.'}
  const language=detectChatLanguage(question.text,question.language||assistant.language||'km')
  if(detectChatLanguage(answer,language)!==language)return {error:'The answer language differs from the question. Open Teach AI and choose the matching language and question before saving.'}
  return {seed:{question:question.text,answer,scope:assistant.scope||question.scope||'general',language,messageId:assistant.id}}
}

export function acceptedChatLanguage(requested,reply){
  return supported.has(requested)&&reply?.role==='assistant'&&reply.language===requested&&!['gemini_unavailable'].includes(reply.source)&&!['blocked','live'].includes(reply.kind)?requested:null
}
const modelSources={gemini_generated:'Gemini · AI-generated',gemini_grounded_draft:'Gemini · Knowledge draft (unreviewed)',gemini_unavailable:'Local reply · Gemini unavailable'}
export function chatReplySource(message){
  if(message?.role!=='assistant')return null
  if(Object.hasOwn(modelSources,message.source))return modelSources[message.source]
  if(['knowledge_exact','knowledge_cross_scope'].includes(message.source))return 'Published Knowledge V2'
  if(message.source==='academy_reference')return 'Academy reference · not confirmed as published'
  if(message.source==='academy_conversation')return 'Local conversation'
  return null
}
export function chatTeachSeed(messages,index,settings={}){
  const m=messages[index],q=messages[index-1]
  if(m?.role!=='assistant'||q?.role!=='user'||['live','blocked'].includes(m.kind)||typeof q.text!=='string'||!q.text.trim()||q.text.length>240)return null
  const language=detectChatLanguage(q.text,q.language||m.language||settings.language)
  const canPrefill=m.kind==='answer'&&typeof m.text==='string'&&m.text.length<=2000&&!Object.hasOwn(modelSources,m.source)&&m.source!=='academy_reference'&&detectChatLanguage(m.text,m.language)===language
  return {question:q.text,answer:canPrefill?m.text:'',scope:q.scope||m.scope||settings.scope||'general',language,messageId:m.id}
}
