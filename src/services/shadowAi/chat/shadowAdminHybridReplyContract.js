const languages=new Set(['km','en','zh','ja','ko'])
const sources=new Set(['gemini_generated','gemini_grounded_draft'])
const notices={
  km:'\n\nGemini មិនអាចឆ្លើយនៅពេលនេះទេ។ សូមសាកល្បងម្តងទៀតនៅពេលក្រោយ។',
  en:'\n\nGemini is currently unavailable. Please try again later.',
  zh:'\n\nGemini 暂时不可用，请稍后重试。',
  ja:'\n\nGemini は現在利用できません。後でもう一度お試しください。',
  ko:'\n\n현재 Gemini를 사용할 수 없습니다. 나중에 다시 시도해 주세요.'
}
export function normalizeHybridModelReply(result){
  if(result?.status!=='ok'||result.knowledge_published!==false)return null
  const a=result.answer
  if(!a||typeof a.text!=='string'||!a.text.trim()||a.text.length>12000||!languages.has(a.language)||!sources.has(a.source)||!['answer','unknown'].includes(a.kind)||!Number.isSafeInteger(a.processing_ms)||a.processing_ms<0)return null
  if(a.source==='gemini_grounded_draft'&&(a.kind!=='unknown'||!Number.isSafeInteger(a.knowledge_version)||a.knowledge_version<1||a.knowledge_version>2147483647))return null
  if(a.source==='gemini_generated'&&a.knowledge_version!==null)return null
  return {text:a.text.trim(),kind:a.kind,source:a.source,language:a.language,processing_ms:a.processing_ms,knowledge_version:a.knowledge_version}
}
export function modelUnavailableReply(local,language){
  const notice=notices[language]??notices.en
  return {...local,text:local.text.slice(0,12000-notice.length)+notice,source:'gemini_unavailable'}
}
