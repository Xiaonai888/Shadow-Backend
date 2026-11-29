import { ACADEMY_LIMITS, normalizeAcademyKnowledge } from './shadowAcademyKnowledgeInput.js'

const invalid=()=>Object.assign(new Error('Invalid Academy document'),{code:'SHADOW_AI_ACADEMY_INVALID',statusCode:400})
const unsupported=()=>Object.assign(new Error('Document format is not supported by the configured extractor'),{code:'SHADOW_AI_ACADEMY_DOCUMENT_UNSUPPORTED',statusCode:415})
const failed=()=>Object.assign(new Error('Document extraction failed'),{code:'SHADOW_AI_ACADEMY_DOCUMENT_FAILED',statusCode:422})
const formats=Object.freeze({txt:{mime:'text/plain',maxBytes:ACADEMY_LIMITS.documentBytes},docx:{mime:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',maxBytes:2*1024*1024},pdf:{mime:'application/pdf',maxBytes:2*1024*1024}})

export function createShadowAcademyDocumentInput({extractDocx,extractPdf}={}){
  if((extractDocx!==undefined&&typeof extractDocx!=='function')||(extractPdf!==undefined&&typeof extractPdf!=='function'))throw new TypeError('Invalid document extractor')
  return async function prepare({filename,mime,buffer,title,category,language}={}){
    if(typeof filename!=='string'||filename.length>255||/[\\/\u0000-\u001f]/u.test(filename)||!Buffer.isBuffer(buffer)||!buffer.length)throw invalid()
    const extension=filename.split('.').pop()?.toLowerCase()
    if(!Object.hasOwn(formats,extension))throw unsupported()
    const format=formats[extension]
    if(mime!==format.mime||buffer.length>format.maxBytes)throw invalid()
    let text
    if(extension==='txt'){
      try{text=new TextDecoder('utf-8',{fatal:true}).decode(buffer)}catch{throw failed()}
    }else{
      if(extension==='docx'&&(buffer.length<4||!buffer.subarray(0,4).equals(Buffer.from([80,75,3,4]))))throw invalid()
      if(extension==='pdf'&&buffer.subarray(0,5).toString('ascii')!=='%PDF-')throw invalid()
      const extractor=extension==='docx'?extractDocx:extractPdf
      if(!extractor)throw unsupported()
      try{text=await extractor(buffer,{maxOutputBytes:ACADEMY_LIMITS.documentBytes})}catch{throw failed()}
    }
    if(typeof text!=='string'||!text.trim()||Buffer.byteLength(text,'utf8')>ACADEMY_LIMITS.documentBytes)throw failed()
    const input={kind:'document',title,category,language,text}
    normalizeAcademyKnowledge(input)
    return input
  }
}
