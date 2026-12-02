import {isShareableChatText} from './shadowAdminLlmPrompt.js'
const scopes=new Set(['general','discover','support','reader','author','account','diamonds','pdf'])
const langs=new Set(['km','en','zh','ja','ko'])
const normalize=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu,' ').trim()
function features(value){
  const terms=normalize(value).split(/\s+/u).filter(Boolean),result=new Set()
  for(const term of terms){
    const chars=[...term]
    if(chars.length>=2&&/^[a-z0-9]+$/u.test(term))result.add('w:'+term)
    for(let i=0;i+2<chars.length;i++)result.add('g:'+chars.slice(i,i+3).join(''))
  }
  return result
}
function score(a,b){if(!a.size||!b.size)return 0;let common=0;for(const x of a)if(b.has(x))common++;return 2*common/(a.size+b.size)}
export function rankAdminLlmEvidence({entries,question,scope='general',language='km'}={}){
  if(!Array.isArray(entries)||entries.length>500||!isShareableChatText(question)||!scopes.has(scope)||!langs.has(language))return []
  const query=features(question)
  const ranked=[]
  for(const row of entries){
    if(row?.answer_kind!=='informational'||row.live_topic!==null||!scopes.has(row.scope)||scope!=='general'&&row.scope!==scope&&row.scope!=='general'||!langs.has(row.language)||!isShareableChatText(row.question,240)||!isShareableChatText(row.answer,2000))continue
    const variants=[row.question,...(Array.isArray(row.variants)?row.variants.slice(0,5):[])].filter(x=>isShareableChatText(x,240))
    const match=Math.max(...variants.map(v=>normalize(v)===normalize(question)?1:score(query,features(v))))
    if(match<0.22)continue
    ranked.push({row,match})
  }
  ranked.sort((a,b)=>b.match-a.match||Number(b.row.language===language)-Number(a.row.language===language)||String(a.row.id).localeCompare(String(b.row.id)))
  return ranked.slice(0,4).map(({row},i)=>({ref:`K${i+1}`,question:row.question,answer:row.answer,language:row.language,scope:row.scope}))
}
