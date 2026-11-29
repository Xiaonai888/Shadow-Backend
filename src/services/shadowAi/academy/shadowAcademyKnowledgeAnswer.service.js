const canonical=value=>value.normalize('NFC').trim().replace(/\s+/gu,' ').toLowerCase()
const unavailable=()=>({status:'knowledge_unavailable',answer:null,sources:[]})
export function createShadowAcademyKnowledgeAnswer({retrieval,knowledgeStore}={}){
 if(typeof retrieval?.search!=='function'||typeof knowledgeStore?.read!=='function')throw new TypeError('Academy knowledge dependencies required')
 return Object.freeze({async preview({message,language}={}){
  if(typeof message!=='string'||Buffer.byteLength(message,'utf8')>640||[...message.trim()].length<3||[...message.trim()].length>160)return {status:'query_not_supported',answer:null,sources:[]}
  try{
   const rows=await retrieval.search({query:message,language,limit:8})
   const exact=[...new Map(rows.filter(r=>r.kind==='qa'&&r.exact_question&&canonical(r.question)===canonical(message)).map(r=>[r.source_id,r])).values()]
   if(exact.length>1)return {status:'conflicting_answers',answer:null,sources:exact.map(r=>({id:r.source_id,version:r.version,title:r.title}))}
   if(exact.length===1){
    const row=exact[0],source=await knowledgeStore.read(row.source_id)
    if(source.deleted!==false||source.kind!=='qa'||source.version!==row.version||source.current_version!==row.version||source.question==null||canonical(source.question)!==canonical(message)||![language,'multi'].includes(source.language)||!Array.isArray(source.chunks)||source.chunks.length<1||source.chunks.length>64||source.chunks.some(v=>typeof v!=='string'||[...v].length>1600))return unavailable()
    const answer=source.chunks.join('\n\n')
    if(!answer.trim()||[...answer].length>8000)return unavailable()
    return {status:'exact_answer',answer,sources:[{id:row.source_id,version:row.version,title:row.title}]}
   }
   return {status:rows.length?'related_sources':'no_match',answer:null,sources:rows.slice(0,5).map(r=>({id:r.source_id,version:r.version,title:r.title,chunk_no:r.chunk_no,excerpt:r.body,score:r.score}))}
  }catch{return unavailable()}
 }})
}
