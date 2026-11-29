import React,{useEffect,useRef,useState} from 'react'
import {tiktokOAuthApi} from '../../services/tiktokOAuthApi.js'
import './socialPromotion.css'
const states={connected:'Connected',refresh_required:'Token refresh required',reauth_required:'Reconnect required'}
const validRow=r=>r&&typeof r.id==='string'&&typeof r.display_name==='string'&&typeof r.external_id==='string'&&Object.hasOwn(states,r.status)&&typeof r.token_expires_at==='string'&&Number.isFinite(Date.parse(r.token_expires_at))&&r.publishing_enabled===false
export default function TikTokAccountManager({disabled=false,onBusyChange}={}){
  const [items,setItems]=useState([]),[page,setPage]=useState(1),[hasMore,setHasMore]=useState(false),[refresh,setRefresh]=useState(0)
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[connectError,setConnectError]=useState('')
  const lock=useRef(false),mounted=useRef(false)
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  useEffect(()=>{
    const ctrl=new AbortController()
    setLoading(true);setItems([]);setHasMore(false);setError('')
    tiktokOAuthApi.list(page,ctrl.signal).then(data=>{
      if(ctrl.signal.aborted)return
      if(data.page!==page||!Array.isArray(data.items)||data.items.length>10||!data.items.every(validRow)||typeof data.hasMore!=='boolean'||data.publishing_enabled!==false)throw Error('SOCIAL_TIKTOK_RESPONSE_INVALID')
      setItems(data.items);setHasMore(data.hasMore)
    }).catch(e=>{if(!ctrl.signal.aborted)setError(e.message)}).finally(()=>{if(!ctrl.signal.aborted)setLoading(false)})
    return()=>ctrl.abort()
  },[page,refresh])
  async function connect(){
    if(disabled||lock.current)return
    lock.current=true;setBusy(true);setConnectError('');onBusyChange?.(true)
    try{await tiktokOAuthApi.connect()}catch(e){if(mounted.current)setConnectError(e.message)}finally{lock.current=false;if(mounted.current){setBusy(false);onBusyChange?.(false)}}
  }
  return <section className="sp-panel sp-stack">
    <div className="sp-heading"><div className="sp-inline"><span className="sp-brand tiktok" aria-hidden="true"><svg width="23" height="23" viewBox="0 0 24 24" fill="currentColor"><path d="M15 3h3c.2 2.4 1.5 4 4 4.2v3a8 8 0 0 1-4-1.3V16a6 6 0 1 1-6-6v3a3 3 0 1 0 3 3V3Z"/></svg></span><h3>TikTok Accounts</h3></div><button className="sp-primary" type="button" disabled={disabled||busy} onClick={connect}>{busy?'Connecting…':'+ Connect Account'}</button></div>
    <p className="sp-muted">Login Kit connection only. Automatic publishing is not enabled. To renew authorization, connect the same TikTok account again.</p>
    {connectError&&<p className="sp-error" role="alert">{connectError}</p>}
    <div className="sp-heading"><strong>Connected accounts</strong><button type="button" disabled={disabled||busy||loading} onClick={()=>setRefresh(n=>n+1)}>Refresh</button></div>
    {loading?<p role="status">Loading TikTok accounts…</p>:error?<p className="sp-error" role="alert">{error}</p>:items.length===0?<p>No TikTok accounts on this page.</p>:items.map(row=><div key={row.id} className="sp-record"><div><strong>{row.display_name}</strong><small>{states[row.status]}</small><small>Access token expires: {new Date(row.token_expires_at).toLocaleString()}</small></div><small>Publishing unavailable</small></div>)}
    <div className="sp-pagination"><button type="button" disabled={disabled||busy||loading||page===1} onClick={()=>setPage(n=>n-1)}>Previous</button><span>Page {page}</span><button type="button" disabled={disabled||busy||loading||!hasMore} onClick={()=>setPage(n=>n+1)}>Next</button></div>
  </section>
}
