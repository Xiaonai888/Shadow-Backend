const base=(import.meta.env.VITE_API_URL||'https://shadow-backend-kucw.onrender.com').replace(/\/+$/,'')
const root='/api/admin/social-promotion/update-today-diagnostics'
const token=()=>sessionStorage.getItem('shadow_admin_token')||localStorage.getItem('shadow_admin_token')||''
async function request(path,{method='GET',body,signal,excel=false}={}){
  const session=token(); if(!session)throw new Error('Admin session is missing. Sign in again.')
  const r=await fetch(base+root+path,{method,signal,credentials:'include',cache:'no-store',headers:{Authorization:`Bearer ${session}`,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})})
  if(token()!==session)throw new Error('Admin session changed.')
  if(r.status===404||r.status===501)throw new Error('Diagnostics backend is not available yet.')
  if(excel&&r.ok&&r.headers.get('content-type')?.includes('spreadsheetml.sheet'))return r.blob()
  const data=await r.json().catch(()=>null)
  if(!r.ok||data?.ok!==true||excel)throw new Error(data?.code||`Request failed (${r.status})`)
  return data
}
export const diagnosticsApi={
  snapshot:(signal,{refresh=false}={})=>request(refresh?'?refresh=1':'',{signal}),
  setEnabled:(enabled,signal)=>request('/settings',{method:'PUT',body:{enabled},signal}),
  exportExcel:signal=>request('/export',{excel:true,signal})
}
