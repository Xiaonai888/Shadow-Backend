import { ACADEMY_GEMINI_LIMITS } from './shadowAcademyGeminiBatchPrompt.js'

const invalid=()=>Object.assign(new Error('Invalid Academy teacher response'),{code:'SHADOW_AI_ACADEMY_TEACHER_RESPONSE_INVALID',statusCode:503})
export function parseAcademyGeminiResponse(body){
  if(!body||typeof body!=='object'||Array.isArray(body))throw invalid()
  let size
  try{size=Buffer.byteLength(JSON.stringify(body),'utf8')}catch{throw invalid()}
  if(size>ACADEMY_GEMINI_LIMITS.maxResponseBytes||body.promptFeedback?.blockReason)throw invalid()
  const candidates=body.candidates
  if(!Array.isArray(candidates)||candidates.length!==1||candidates[0]?.finishReason!=='STOP')throw invalid()
  const parts=candidates[0]?.content?.parts
  if(!Array.isArray(parts)||parts.length<1||parts.length>16)throw invalid()
  const visible=[]
  for(const part of parts){
    if(!part||typeof part!=='object'||typeof part.text!=='string'||Object.keys(part).some(key=>!['text','thought','thoughtSignature'].includes(key)))throw invalid()
    if(part.thought!==undefined&&typeof part.thought!=='boolean')throw invalid()
    if(part.thought!==true)visible.push(part.text)
  }
  if(visible.length!==1||!visible[0].trim())throw invalid()
  let value
  try{value=JSON.parse(visible[0])}catch{throw invalid()}
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==1||!Array.isArray(value.lessons)||value.lessons.length>10)throw invalid()
  return value.lessons
}
