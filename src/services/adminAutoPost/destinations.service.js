import { AutoPostError, requireDestinationId } from './validation.service.js'
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CHAT=/^-[1-9]\d{0,15}$/
const fields='id,external_id,display_name,status,token_expires_at,promotion_language'
const fail=(code='AAP_DESTINATION_UNAVAILABLE',status=503)=>{throw new AutoPostError(code,status)}
const language=v=>{if(!['km','en'].includes(v))fail('AAP_INVALID',400);return v}
const validChat=v=>typeof v==='string'&&CHAT.test(v)&&Number.isSafeInteger(Number(v))
const validName=v=>typeof v==='string'&&!!v.trim()&&v.length<=300
const numeric=(v,def,max)=>{if(v===undefined)return def;if(!['number','string'].includes(typeof v)||!/^\d{1,4}$/.test(String(v))||Number(v)<1||Number(v)>max)fail('AAP_INVALID',400);return Number(v)}
const like=s=>s.replace(/[\\%_]/g,'\\$&')
// Uses existing Shadow-owned Facebook Page connections and Telegram Social Connections.
// No provider token is returned. Destination IDs are stable internal references; Telegram IDs include the numeric chat ID.
export function createAdminAutoPostDestinations({db,registry,primary,canPublish=()=>false,clock=Date.now}={}){
  if(!db?.from||!registry?.list||!primary?.get||typeof canPublish!=='function')throw new TypeError('AAP_DESTINATION_DEPENDENCIES')
  function facebook(row,lang){
    if(!UUID.test(row?.id||'')||!validName(row.display_name)||row.promotion_language!==lang||!/^\d{1,40}$/.test(row.external_id||'')||!['connected','disabled','reauth_required','revoked'].includes(row.status))fail()
    const validExpiry=row.token_expires_at===null||(Number.isFinite(Date.parse(row.token_expires_at))&&Date.parse(row.token_expires_at)>clock())
    return {id:`fb:${row.id.toLowerCase()}`,name:row.display_name,language:lang,platform:'facebook',type:'page',ready:row.status==='connected'&&validExpiry&&canPublish('facebook',lang)===true}
  }
  function fbQuery(lang,options){return db.from('social_media_connections').select(fields,options).eq('owner_type','admin').eq('owner_id','shadow').eq('platform','facebook').eq('promotion_language',lang)}
  async function telegram(lang){
    let r,p;try{[r,p]=await Promise.all([registry.list(lang),primary.get(lang)])}catch{fail()}
    if(r?.language!==lang||p?.language!==lang||r.legacyChatId!==p.chatId||!Array.isArray(r.items)||r.items.length>20||typeof r.botConfigured!=='boolean')fail()
    const out=[],seen=new Set()
    function add(chat,name,kind,enabled){
      if(!validChat(chat)||!validName(name)||!['group','channel'].includes(kind)||seen.has(chat))fail()
      seen.add(chat);out.push({id:`tg:${lang}:${chat}`,name,language:lang,platform:'telegram',type:kind,ready:enabled===true&&r.botConfigured===true&&canPublish('telegram',lang)===true})
    }
    // The primary enabled flag controls AUTOMATIC STORY PROMOTION, not this manual publisher.
    // Unverified legacy primary destinations must be verified in Social Connections first.
    if(p.chatId!==null&&p.title!==null&&p.kind!==null)add(p.chatId,p.title,p.kind,true)
    for(const item of r.items)add(item.chatId,item.title,item.kind,item.enabled)
    return out.sort((a,b)=>a.id.localeCompare(b.id))
  }
  async function read(query){try{const result=await query;if(result?.error||!Array.isArray(result?.data))fail();return result}catch{fail()}}
  return Object.freeze({
    async list(input={}){
      if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['language','page','limit','query'].includes(k)))fail('AAP_INVALID',400)
      const lang=language(input.language),page=numeric(input.page,1,1000),limit=numeric(input.limit,30,30),query=input.query===undefined?'':input.query
      if(typeof query!=='string'||query.length>100||/[\x00-\x1f]/.test(query))fail('AAP_INVALID',400)
      const offset=(page-1)*limit,term=query.trim()
      const filtered=options=>{let q=fbQuery(lang,options);return term?q.ilike('display_name',`%${like(term)}%`):q}
      // Count in the database so an offset beyond the Facebook rows never requests an invalid range.
      const [head,tg]=await Promise.all([filtered({count:'exact',head:true}),telegram(lang)])
      const count=head?.count;if(head?.error||!Number.isSafeInteger(count)||count<0)fail()
      const result=offset<count?await read(filtered().order('id',{ascending:true}).range(offset,Math.min(offset+limit,count)-1)):{data:[]}
      if(result.data.length!==Math.min(limit,Math.max(0,count-offset)))fail() // concurrent change: reload
      const f=result.data.map(row=>facebook(row,lang)),t=tg.filter(x=>x.name.toLowerCase().includes(term.toLowerCase()))
      const items=[...f,...t.slice(Math.max(0,offset-count),Math.max(0,offset-count)+limit-f.length)]
      return {items,page,hasMore:offset+items.length<count+t.length}
    },
    async resolve(lang,ids){
      language(lang);if(!Array.isArray(ids)||ids.length>100||new Set(ids).size!==ids.length)fail('AAP_INVALID',400)
      const fb=[],tg=[];for(const raw of ids){const id=requireDestinationId(raw);if(id.startsWith('fb:')&&UUID.test(id.slice(3))&&id===id.toLowerCase())fb.push(id.slice(3));else if(id.startsWith(`tg:${lang}:`)&&validChat(id.slice(6)))tg.push(id);else fail('AAP_DESTINATION_NOT_READY',409)}
      const [f,t]=await Promise.all([fb.length?read(fbQuery(lang).in('id',fb).limit(100)):Promise.resolve({data:[]}),tg.length?telegram(lang):Promise.resolve([])])
      const map=new Map([...f.data.map(row=>facebook(row,lang)),...t].map(row=>[row.id,row]))
      return ids.map(id=>{const row=map.get(id);if(!row)fail('AAP_DESTINATION_NOT_READY',409);return row})
    }
  })
}
