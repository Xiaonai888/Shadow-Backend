export const ACADEMY_CATEGORIES = Object.freeze(['communication','reasoning','story','recommendation','support','search','author','language','general','safety','platform','shopping'])
export const ACADEMY_LANGUAGES = Object.freeze(['km','en','zh','ko','ja','multi'])
export const ACADEMY_LIMITS = Object.freeze({ documentBytes:160000,chunkChars:1600,chunkCount:64,answerChars:8000 })

const invalid = () => Object.assign(new Error('Invalid Academy knowledge input'),{code:'SHADOW_AI_ACADEMY_INVALID',statusCode:400})
const unsafe = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u
const charCount = value => [...value].length
function clean(value,max) {
  if(typeof value!=='string'||unsafe.test(value)||Buffer.byteLength(value,'utf8')>ACADEMY_LIMITS.documentBytes) throw invalid()
  const text=value.normalize('NFC').replace(/\r\n?/gu,'\n').trim()
  if(!text||charCount(text)>max) throw invalid()
  return text
}
export function splitAcademyKnowledgeText(value) {
  const text=clean(value,ACADEMY_LIMITS.chunkChars*ACADEMY_LIMITS.chunkCount)
  const chunks=[]
  let current=''
  const append=part=>{
    if(!part.trim())return
    if(chunks.length>=ACADEMY_LIMITS.chunkCount)throw invalid()
    chunks.push(part.trim())
  }
  for(const paragraph of text.split(/\n[\t ]*\n+/u)) {
    const part=paragraph.trim()
    if(!part)continue
    if(charCount(part)>ACADEMY_LIMITS.chunkChars){
      if(current){append(current);current=''}
      const chars=[...part]
      for(let i=0;i<chars.length;i+=ACADEMY_LIMITS.chunkChars)append(chars.slice(i,i+ACADEMY_LIMITS.chunkChars).join(''))
    }else if(current&&charCount(current)+2+charCount(part)>ACADEMY_LIMITS.chunkChars){append(current);current=part}
    else current=current?`${current}\n\n${part}`:part
  }
  if(current)append(current)
  if(!chunks.length||Buffer.byteLength(JSON.stringify(chunks),'utf8')>190000)throw invalid()
  return chunks
}
export function normalizeAcademyKnowledge(input) {
  if(!input||typeof input!=='object'||Array.isArray(input)||!['document','qa'].includes(input.kind)||!ACADEMY_CATEGORIES.includes(input.category)||!ACADEMY_LANGUAGES.includes(input.language))throw invalid()
  const allowed=input.kind==='qa'?['kind','title','category','language','question','answer']:['kind','title','category','language','text']
  if(Object.keys(input).some(key=>!allowed.includes(key)))throw invalid()
  const title=clean(input.title,200)
  const question=input.kind==='qa'?clean(input.question,1000):null
  const text=input.kind==='qa'?clean(input.answer,ACADEMY_LIMITS.answerChars):input.text
  return {kind:input.kind,title,category:input.category,language:input.language,question,chunks:splitAcademyKnowledgeText(text)}
}
