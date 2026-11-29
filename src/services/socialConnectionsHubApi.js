export const connectionLanguages=Object.freeze([['km','ខ្មែរ','🇰🇭'],['en','English','🌐'],['zh','中文','🇨🇳'],['ko','한국어','🇰🇷'],['ja','日本語','🇯🇵']])
export const connectionPlatforms=Object.freeze([['facebook','Facebook','f'],['instagram','Instagram','◎'],['threads','Threads','@'],['tiktok','TikTok','♪'],['telegram','Telegram','➤']])
const languages=new Set(connectionLanguages.map(x=>x[0]))
const platforms=new Set(connectionPlatforms.slice(0,3).map(x=>x[0]))
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const id=v=>{if(typeof v!=='string'||!uuid.test(v))throw new Error('SOCIAL_CONNECTION_ID_INVALID');return v}
const mapping=v=>{if(v!==null&&!languages.has(v))throw new Error('SOCIAL_LANGUAGE_MAPPING_INVALID');return v}
const provider=v=>{if(!platforms.has(v))throw new Error('SOCIAL_OAUTH_PROVIDER_INVALID');return v==='threads'?'threads':'facebook'}
export function createSocialConnectionsHubApi({base,session,fetchImpl=globalThis.fetch}={}){
  if(typeof base!=='string'||typeof session!=='function'||typeof fetchImpl!=='function')throw new TypeError('SOCIAL_CONNECTION_API_REQUIRED')
  const origin=new URL(base)
  if(!['https:','http:'].includes(origin.protocol)||origin.username||origin.password||origin.search||origin.hash||origin.pathname!=='/')throw new Error('SOCIAL_CONNECTION_API_INVALID')
  const root='/api/admin/social-connection-language',oauth='/api/admin/social-oauth',link='/api/admin/social-oauth-link'
  async function request(path,{method='GET',body,signal}={}){
    const token=session()
    if(typeof token!=='string'||!token)throw new Error('Admin session is missing. Sign in again.')
    const r=await fetchImpl(origin.origin+path,{method,signal,credentials:'include',redirect:'error',cache:'no-store',headers:{Authorization:`Bearer ${token}`,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})})
    const data=await r.json().catch(()=>null)
    if(session()!==token)throw new Error('Admin session changed. Reload this page.')
    if(!r.ok||data?.ok!==true)throw new Error(typeof data?.code==='string'&&/^(SOCIAL|TELEGRAM)_[A-Z0-9_]{1,100}$/.test(data.code)?data.code:`Request failed (${r.status})`)
    return data
  }
  return {
    async list(platform,language,page=1,signal){
      if(!platforms.has(platform)||(!languages.has(language)&&!['all','unassigned'].includes(language))||!Number.isInteger(page)||page<1||page>1000)throw new Error('SOCIAL_LANGUAGE_LIST_INVALID')
      const r=await request(`${root}?${new URLSearchParams({platform,language,page:String(page)})}`,{signal})
      if(!Array.isArray(r.items)||r.items.length>10||r.page!==page||r.pageSize!==10||typeof r.hasMore!=='boolean'||r.items.some(x=>!uuid.test(x?.id||'')||x.platform!==platform||typeof x.display_name!=='string'||!Array.isArray(x.bots)||!Object.hasOwn(x,'promotion_language')||(x.promotion_language!==null&&!languages.has(x.promotion_language))||(language==='unassigned'&&x.promotion_language!==null)||(languages.has(language)&&x.promotion_language!==language)))throw new Error('SOCIAL_LANGUAGE_RESPONSE_INVALID')
      return r
    },
    map:(value,language,expectedLanguage)=>request(`${root}/${id(value)}`,{method:'PUT',body:{language:mapping(language),expectedLanguage:mapping(expectedLanguage)}}),
    start:(platform,connectionId=null)=>request(`${oauth}${provider(platform)==='threads'?'/threads':''}/start`,{method:'POST',body:{connectionId:connectionId===null?null:id(connectionId)}}),
    assign:(value,bot,assigned)=>{if(!['promotion','event'].includes(bot)||typeof assigned!=='boolean')throw new Error('SOCIAL_BOT_ASSIGNMENT_INVALID');return request(`${oauth}/assignments/${id(value)}`,{method:'PUT',body:{bot,assigned}})},
    linkStart:platform=>request(`${link}/start`,{method:'POST',body:{provider:provider(platform)}}),
    linkStatus:(value,signal)=>request(`${link}/${id(value)}`,{signal}),
    linkApprove:(value,keys)=>{if(!Array.isArray(keys)||!keys.length||keys.length>200||new Set(keys).size!==keys.length||keys.some(k=>typeof k!=='string'||!/^(facebook|instagram|threads):[0-9]{1,40}$/.test(k)))throw new Error('SOCIAL_LINK_SELECTION_INVALID');return request(`${link}/${id(value)}/approve`,{method:'POST',body:{keys}})},
    linkCancel:value=>request(`${link}/${id(value)}/cancel`,{method:'POST',body:{}})
  }
}
export const socialConnectionsHubApi=createSocialConnectionsHubApi({base:import.meta.env?.VITE_API_URL||'https://shadow-backend-kucw.onrender.com',session:()=>sessionStorage.getItem('shadow_admin_token')||localStorage.getItem('shadow_admin_token')||''})
