import React,{useEffect,useRef,useState} from 'react'
import {eventLanguages} from '../../../services/telegramEventAdminApi'
import {eventMultiSocialSettingsApi} from '../../../services/eventMultiSocialSettingsApi'
import {socialPromotionApi} from '../../../services/socialPromotionApi'
import {socialEventNames,socialEventMaxTargets,connectionReady,selectionFromSlot,sameSelection,toggleDestination,validateSharedPage} from './eventSocialSelection'
import './telegramEventMultiSocial.css'

export default function TelegramEventMultiSocialAccount(props){
  return <SocialSelection key={`${props.language}:${props.platform}`} {...props}/>
}
function SocialSelection({language,platform,onSaved,onBusyChange}){
  const [slot,setSlot]=useState(null),[selected,setSelected]=useState([]),[rows,setRows]=useState([])
  const [page,setPage]=useState(1),[hasMore,setHasMore]=useState(false),[refresh,setRefresh]=useState(0)
  const [limit,setLimit]=useState(socialEventMaxTargets),[loading,setLoading]=useState(true),[pageLoading,setPageLoading]=useState(true),[busy,setBusy]=useState(false)
  const [error,setError]=useState(''),[pageError,setPageError]=useState(''),[saveError,setSaveError]=useState(''),[notice,setNotice]=useState(''),[publishingEnabled,setPublishingEnabled]=useState(false)
  const mounted=useRef(false),lock=useRef(false)
  const changed=Boolean(slot&&!sameSelection(selected,slot))
  const selectedIds=new Set(selected.map(r=>r.id))
  const allReady=selected.every(r=>connectionReady(r))
  const needsAssignment=Boolean(slot?.targets.some(r=>!r.assigned))
  const canSave=Boolean(slot&&!loading&&!busy&&allReady&&(changed||needsAssignment))
  const noun=platform==='facebook'?'Pages':'Accounts'
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  useEffect(()=>{
    const controller=new AbortController()
    setLoading(true);setSlot(null);setSelected([]);setError('');setSaveError('');setNotice('')
    eventMultiSocialSettingsApi.list(controller.signal).then(data=>{
      if(controller.signal.aborted)return
      setPublishingEnabled(data.publishing_enabled===true)
      const item=data.items?.find(r=>r.language===language&&r.platform===platform)
      if(!item||!Number.isFinite(Date.parse(item.updated_at))||data.max_targets!==socialEventMaxTargets)throw new Error('Multi-account settings unavailable. Check backend deployment.')
      setSelected(selectionFromSlot(item));setSlot(item);setLimit(data.max_targets)
    }).catch(e=>{if(!controller.signal.aborted)setError(e.message)}).finally(()=>{if(!controller.signal.aborted)setLoading(false)})
    return()=>controller.abort()
  },[language,platform,refresh])
  useEffect(()=>{
    const controller=new AbortController()
    setPageLoading(true);setRows([]);setHasMore(false);setPageError('')
    socialPromotionApi.connections({platform,page},controller.signal).then(data=>{
      if(controller.signal.aborted)return
      setRows(validateSharedPage(data,platform));setHasMore(data.hasMore)
    }).catch(e=>{if(!controller.signal.aborted)setPageError(e.message)}).finally(()=>{if(!controller.signal.aborted)setPageLoading(false)})
    return()=>controller.abort()
  },[platform,page,refresh])
  useEffect(()=>{onBusyChange?.(busy||changed);return()=>onBusyChange?.(false)},[busy,changed,onBusyChange])
  useEffect(()=>{
    if(!busy&&!changed)return
    const warn=e=>{e.preventDefault();e.returnValue=''}
    window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)
  },[busy,changed])
  function reload(){if(lock.current||changed&&!window.confirm('Discard unsaved selection?'))return;setPage(1);setRefresh(n=>n+1)}
  function toggle(row){setSelected(old=>toggleDestination(old,row,limit));setNotice('');setSaveError('')}
  async function save(){
    if(!canSave||lock.current)return
    const ids=selected.map(r=>r.id)
    lock.current=true;setBusy(true);setSaveError('');setNotice('')
    try{
      const data=await eventMultiSocialSettingsApi.save(language,platform,{connection_ids:ids,updated_at:slot.updated_at})
      const item=data.item
      if(!item||item.language!==language||item.platform!==platform||!Number.isFinite(Date.parse(item.updated_at))||!sameSelection(selected,item))throw new Error('Save not confirmed. Reload before retrying.')
      const next=selectionFromSlot(item)
      if(mounted.current){setSlot(item);setSelected(next);setPublishingEnabled(data.publishing_enabled===true);setNotice('Settings saved.');onSaved?.(item)}
    }catch(e){if(mounted.current)setSaveError(e.message)}finally{lock.current=false;if(mounted.current)setBusy(false)}
  }
  if(!socialEventNames[platform])return null
  return <section className="te-panel te-multi-social">
    <header className="te-head"><div><h3>{socialEventNames[platform]} Settings · {eventLanguages.find(l=>l.code===language)?.name}</h3><p>Choose existing shared {noun.toLowerCase()} for this language.</p></div><button type="button" disabled={busy||loading||pageLoading} onClick={reload}>Refresh</button></header>
    <div className="te-note"><strong>{selected.length}/{limit} selected {noun}</strong><p>Shared connections only. No additional login for connected accounts.</p><small>{publishingEnabled?'Event publishing enabled.':'Assignment only — automatic Event publishing is not enabled yet.'}</small></div>
    {error&&<p className="te-error" role="alert">{error}</p>}{saveError&&<p className="te-error" role="alert">{saveError}</p>}{notice&&<p role="status" className="te-note">{notice}</p>}
    {loading?<p role="status">Loading settings…</p>:slot&&<>
      {selected.length>0&&<div className="te-ms-selected"><strong>Selected {noun}</strong>{selected.map(row=><div key={row.id} className="te-ms-chip"><span>{row.display_name}{!connectionReady(row)&&<small> · Reconnect required</small>}</span><button type="button" disabled={busy} aria-label={`Remove ${row.display_name}`} onClick={()=>toggle(row)}>×</button></div>)}</div>}
      <h4>Available {noun}</h4>
      {pageError&&<p role="alert" className="te-error">{pageError}</p>}
      {pageLoading?<p role="status">Loading shared connections…</p>:!pageError&&rows.length===0?<p className="te-note">No shared {noun.toLowerCase()} found. Add an account in Social Connections.</p>:<div className="te-ms-list">{rows.map(row=>{
        const checked=selectedIds.has(row.id),ready=connectionReady(row),disabled=busy||(!checked&&(!ready||selected.length>=limit||selected.some(r=>r.external_id===row.external_id)))
        return <label key={row.id} className={`te-ms-row${checked?' checked':''}`}><span><strong>{row.display_name}</strong><small>{ready?'Connected':row.status==='connected'?'Expired':row.status.replaceAll('_',' ')}</small></span><input type="checkbox" checked={checked} disabled={disabled} onChange={()=>toggle(row)}/></label>
      })}</div>}
      <div className="te-ms-pagination"><button type="button" disabled={busy||pageLoading||page<=1} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page}</span><button type="button" disabled={busy||pageLoading||!hasMore} onClick={()=>setPage(p=>p+1)}>Next</button></div>
      {!allReady&&<p className="te-error">Remove unavailable selections or reconnect them before saving.</p>}
      <div className="te-actions"><button type="button" disabled={busy||!changed} onClick={()=>{setSelected(selectionFromSlot(slot));setSaveError('');setNotice('')}}>Reset</button><button type="button" className="te-primary" disabled={!canSave} onClick={save}>{busy?'Saving…':'Save Settings'}</button></div>
    </>}
  </section>
}
