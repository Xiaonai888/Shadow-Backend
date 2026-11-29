import { supabase } from '../../../config/supabase.js'
import { shadowLocalInstance } from '../local/shadowLocalInstance.service.js'
import { createShadowAcademyKnowledgeStore } from '../academy/shadowAcademyKnowledgeStore.service.js'
import { createShadowAcademyDocumentInput } from '../academy/shadowAcademyDocumentInput.js'
import { createShadowQaDocxExtractor } from './shadowQaDocxExtractor.js'
import { createShadowQaRuntime } from './shadowQaRuntime.service.js'

let extractorPromise
async function extractDocx(buffer,options){
  extractorPromise??=Promise.all([import('yauzl'),import('saxes')]).then(([zip,xml])=>createShadowQaDocxExtractor({yauzl:zip.default??zip,SaxesParser:xml.SaxesParser??xml.default?.SaxesParser}))
  return (await extractorPromise)(buffer,options)
}
export const shadowQaInstance=createShadowQaRuntime({db:supabase,understandReader:shadowLocalInstance.preOrderBridge.interpretReader,academyStore:createShadowAcademyKnowledgeStore({db:supabase}),prepareDocument:createShadowAcademyDocumentInput({extractDocx})})
