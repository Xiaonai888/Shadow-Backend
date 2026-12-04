import { createHash } from 'node:crypto'
import { SHADOW_QA_SCOPES, SHADOW_QA_LANGUAGES } from './shadowQaKnowledge.js'
import { parseShadowQaWordText, SHADOW_QA_WORD_LIMITS } from './shadowQaWordParser.js'
import { previewShadowQaWord } from './shadowQaWordPreview.js'
import { shadowAiError } from '../shadowAiPolicy.js'

const invalid=()=>shadowAiError('SHADOW_AI_QA_INVALID','Invalid Q&A Word import',400)
const conflict=()=>shadowAiError('SHADOW_AI_QA_CONFLICT','Knowledge changed. Refresh and review again.',409)
const keys=['text','scope','language','expected_version']
export function createShadowQaWordImport({prepareDocument,qaAdmin}={}){
  if(typeof prepareDocument!=='function'||typeof qaAdmin?.read!=='function')throw new TypeError('Academy document input and Q&A reader required')
  let active=false
  return Object.freeze({async preview(input){
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==keys.length||keys.some(key=>!Object.hasOwn(input,key)))throw invalid()
    const {text,scope,language,expected_version}=input
    if(typeof text!=='string'||!text.trim()||Buffer.byteLength(text,'utf8')>SHADOW_QA_WORD_LIMITS.bytes||!SHADOW_QA_SCOPES.includes(scope)||!SHADOW_QA_LANGUAGES.includes(language)||!Number.isInteger(expected_version)||expected_version<1||expected_version>2147483647)throw invalid()
    if(active)throw shadowAiError('SHADOW_AI_QA_BUSY','Word import is busy. Please try again.',429)
    active=true
    try{
      // Reuse existing Academy validation on received text. This buffer is UTF-8 text, not a DOCX upload.
      const buffer=Buffer.from(text,'utf8')
      const source_sha256=createHash('sha256').update(buffer).digest('hex')
      const document=await prepareDocument({filename:'qa-import.txt',mime:'text/plain',buffer,title:'Q&A import',category:'platform',language})
      if(document?.kind!=='document'||document.language!==language||typeof document.text!=='string')throw invalid()
      const pairs=parseShadowQaWordText(document.text)
      const snapshot=await qaAdmin.read()
      if(snapshot?.version!==expected_version)throw conflict()
      const preview=previewShadowQaWord({pairs,snapshot,scope,language})
      // Hash identifies extracted text, not the original Word binary.
      return {...preview,source:{type:'word',sha256:source_sha256,hash_basis:'extracted_text',pair_count:pairs.length},database_reads:1}
    }finally{active=false}
  }})
}
