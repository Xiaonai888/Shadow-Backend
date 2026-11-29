import { createShadowAcademyDocumentInput } from './shadowAcademyDocumentInput.js'
import { createAcademyResourceGate } from './shadowAcademyResourceGate.js'
import { academyReviewAdmin, invalidAcademyReview } from './shadowAcademyReviewRpc.js'
import { validAcademyStoryId } from './shadowAcademyStoryInput.js'

export function createShadowAcademyDocumentUpload({knowledgeStore,extractDocx,extractPdf}={}){
 if(typeof knowledgeStore?.create!=='function'||typeof knowledgeStore?.replace!=='function')throw new TypeError('Academy knowledge store required')
 const prepare=createShadowAcademyDocumentInput({extractDocx,extractPdf}),gate=createAcademyResourceGate({maxConcurrent:1})
 const formats=Object.freeze(['txt',...(extractDocx?['docx']:[]),...(extractPdf?['pdf']:[])])
 return Object.freeze({
  status:()=>({formats:[...formats],max_file_bytes:2*1024*1024,max_text_bytes:160000,original_file_stored:false,external_requests:0}),
  preview:(input)=>gate.run(()=>prepare(input)),
  async save(adminId,{id=null,expectedVersion=0,file}={}){
   const admin=academyReviewAdmin(adminId)
   if(id===null?expectedVersion!==0:!validAcademyStoryId(id)||!Number.isInteger(expectedVersion)||expectedVersion<1||expectedVersion>=2147483647)throw invalidAcademyReview()
   return gate.run(async()=>{
    const source=await prepare(file)
    return id===null?knowledgeStore.create(admin,source):knowledgeStore.replace(admin,id,expectedVersion,source)
   })
  },
 })
}
