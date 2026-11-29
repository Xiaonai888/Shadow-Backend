const languages=new Set(['km','en','zh','ko','ja'])
const scopes=['reader','general']
const safeText=value=>typeof value==='string'&&value.trim()&&[...value].length<=2000&&Buffer.byteLength(value,'utf8')<=8000
export function createShadowAcademyReaderKnowledge({qaCache}={}){
 if(typeof qaCache?.getIndex!=='function')throw new TypeError('Published Q&A cache required')
 return Object.freeze({async answer({message,language,intent}={}){
  if(intent!=='unknown'||!languages.has(language)||typeof message!=='string'||!message.trim()||[...message.trim()].length>240||Buffer.byteLength(message,'utf8')>960)return null
  try{
   const index=await qaCache.getIndex()
   if(!Number.isSafeInteger(index?.version)||index.version<1||typeof index.lookup!=='function')return null
   const rows=scopes.map(scope=>({scope,row:index.lookup({scope,language,question:message})})).filter(x=>x.row!==null)
   if(!rows.length||rows.some(({scope,row})=>row?.scope!==scope||row.language!==language||row.answer_kind!=='informational'||row.live_topic!==null||!safeText(row.answer)))return null
   if(new Set(rows.map(x=>x.row.answer)).size!==1)return null
   return {text:rows[0].row.answer,kind:'knowledge',language,source:'published_qa',knowledge_version:index.version}
  }catch{return null}
 }})
}
