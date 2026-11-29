import { understandAcademyMessage } from './shadowAcademyUnderstanding.js'
import { validAcademyStoryId } from './shadowAcademyStoryInput.js'
import { createAcademyResourceGate } from './shadowAcademyResourceGate.js'
import { createShadowAcademyReaderKnowledge } from './shadowAcademyReaderKnowledge.service.js'
import { academyReviewFault,invalidAcademyReview } from './shadowAcademyReviewRpc.js'

const allowedKeys=['message','language','storyLanguage','storyId','variant']
const storyLanguages=['Khmer','English','Chinese','Korean','Japanese']
const blocked={km:'សូមប្រើមុខងារ Pre-order ដែលមានស្រាប់សម្រាប់ការកក់សៀវភៅ។',en:'Please use the existing Pre-order feature for book reservations.',zh:'请使用现有的预订功能预约书籍。',ko:'도서 예약은 기존 Pre-order 기능을 이용해 주세요.',ja:'書籍の予約は既存の Pre-order 機能をご利用ください。'}
function validate(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!allowedKeys.includes(k)))throw invalidAcademyReview()
 const {message,language='km',storyLanguage=null,storyId=null,variant=0}=input
 if((storyLanguage!==null&&!storyLanguages.includes(storyLanguage))||(storyId!==null&&!validAcademyStoryId(storyId))||!Number.isSafeInteger(variant)||variant<0||variant>1000000)throw invalidAcademyReview()
 let understanding
 try{understanding=understandAcademyMessage({message,language})}catch{throw invalidAcademyReview()}
 return {input:{message,language,storyLanguage,storyId,variant},understanding}
}
function publicReply(reply,language){
 if(!reply||reply.language!==language||typeof reply.kind!=='string'||typeof reply.text!=='string'||!reply.text.trim()||Buffer.byteLength(reply.text,'utf8')>32000)throw academyReviewFault()
 const result={text:reply.text,kind:reply.kind,language,external_requests:0}
 if(Array.isArray(reply.stories)){
  if(reply.stories.length>5||reply.stories.some(s=>!validAcademyStoryId(s?.story_id)||typeof s.title!=='string'||s.title.length>600))throw academyReviewFault()
  result.stories=reply.stories.map(({story_id,title,language,story_type,genre,total_episodes,completed,fully_free,reasons})=>({story_id,title,language,story_type,genre,total_episodes,completed,fully_free,reasons}))
 }
 if(typeof reply.story_status==='string')result.story_status=reply.story_status
 if(validAcademyStoryId(reply.story_id))result.story_id=reply.story_id
 return result
}
export function createShadowAcademyReader({runtime,qaCache,isEnabled,env=process.env}={}){
 if(typeof runtime?.respond!=='function'||typeof isEnabled!=='function')throw new TypeError('Academy reader dependencies required')
 const gate=createAcademyResourceGate({maxConcurrent:2}),knowledge=createShadowAcademyReaderKnowledge({qaCache})
 return Object.freeze({async respond(raw){
  if(env.SHADOW_ACADEMY_READER_ENABLED!=='true'||env.SHADOW_AI_ENABLED!=='true')throw academyReviewFault('SHADOW_AI_ACADEMY_READER_DISABLED',503)
  const {input,understanding}=validate(raw)
  return gate.run(async()=>{
   if(await isEnabled()!==true)throw academyReviewFault('SHADOW_AI_ACADEMY_READER_DISABLED',503)
   if(understanding.intent==='preorder')return {text:blocked[input.language],kind:'protected_route',language:input.language,requires_existing_handler:true,external_requests:0}
   const approved=await knowledge.answer({message:input.message,language:input.language,intent:understanding.intent})
   if(approved)return {...approved,external_requests:0}
   const reply=await runtime.respond(input)
   if(reply?.requires_existing_handler)return {text:blocked[input.language],kind:'protected_route',language:input.language,requires_existing_handler:true,external_requests:0}
   return publicReply(reply,input.language)
  })
 }})
}
