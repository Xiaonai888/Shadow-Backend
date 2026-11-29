import {prepareTikTokOAuth} from './tiktokOAuthSession.js'
const base=(import.meta.env.VITE_API_URL||'https://shadow-backend-kucw.onrender.com').replace(/\/+$/,'')
const root='/api/admin/social-oauth/tiktok'
const session=()=>sessionStorage.getItem('shadow_admin_token')||localStorage.getItem('shadow_admin_token')||''
async function request(path,{body,signal,method='POST'}={}){
  const token=session()
  if(!token)throw Error('Admin session is missing. Sign in again.')
  const response=await fetch(base+root+path,{method,signal,credentials:'include',cache:'no-store',headers:{Authorization:`Bearer ${token}`,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})})
  const data=await response.json().catch(()=>null)
  if(session()!==token)throw Error('Admin session changed. Connect again.')
  if(response.status===404)throw Error('SOCIAL_TIKTOK_API_UNAVAILABLE')
  if(!response.ok||data?.ok!==true)throw Error(typeof data?.code==='string'&&/^SOCIAL_[A-Z0-9_]{1,90}$/.test(data.code)?data.code:`Request failed (${response.status})`)
  return data
}
export const tiktokOAuthApi={
  async connect(){
    const result=await request('/start',{body:{connectionId:null}})
    const url=prepareTikTokOAuth({authorizationUrl:result.authorizationUrl,origin:window.location.origin,storage:sessionStorage})
    window.location.assign(url)
  },
  complete:body=>request('/complete',{body}),
  list:(page=1,signal)=>{
    if(!Number.isInteger(page)||page<1||page>9999)throw Error('SOCIAL_TIKTOK_PAGE_INVALID')
    return request(`/accounts?page=${page}`,{method:'GET',signal})
  }
}
