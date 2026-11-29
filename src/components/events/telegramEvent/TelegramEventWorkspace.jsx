import React,{useCallback,useEffect,useRef,useState} from 'react'
import TelegramEventTab from './TelegramEventTab'
import TelegramEventDestinations from './TelegramEventDestinations'
import {eventDestinationsApi} from '../../../services/telegramEventDestinationsApi'
import TelegramEventMultiHistory from './TelegramEventMultiHistory'
import useEventPublishingSettings from './useEventPublishingSettings'
import {normalizePublishingPlatforms,publishingDestinationState,publishingPlatforms} from './eventPublishingSelection'
import {eventRequest,eventLanguages} from '../../../services/telegramEventAdminApi'
import './telegramEvent.css'
const pending=new Map()
function requestId(eventId,language){
  const key=`shadow.telegram.event.manual.${eventId}.${language}`
  let id=pending.get(key)
  try{id=id||sessionStorage.getItem(key)}catch{}
  if(!id){id=globalThis.crypto.randomUUID();pending.set(key,id);try{sessionStorage.setItem(key,id)}catch{}}
  return {key,id}
}
function clearRequest(key){pending.delete(key);try{sessionStorage.removeItem(key)}catch{}}
export default function TelegramEventWorkspace({onEditorChange}){
  const [editor,setEditor]=useState(false)
  const [history,setHistory]=useState(null)
  const [channels,setChannels]=useState(null)
  const {settings:social,reload:reloadSocial}=useEventPublishingSettings(!channels)
  const [destinations,setDestinations]=useState({items:[],loading:true,error:'',runtime_enabled:false})
  const [destinationRefresh,setDestinationRefresh]=useState(0)
  const [post,setPost]=useState(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const lock=useRef(false)
  const background=useRef(null)
  useEffect(()=>{if(background.current)background.current.inert=Boolean(channels||history||post)},[channels,history,post])
  useEffect(()=>{
    if(channels)return
    const controller=new AbortController()
    setDestinations(old=>({...old,loading:true,error:''}))
    eventDestinationsApi.list(controller.signal).then(data=>{
      if(controller.signal.aborted)return
      if(!Array.isArray(data.items))throw new Error('Invalid destination settings response')
      setDestinations({items:data.items,loading:false,error:'',runtime_enabled:data.runtime_enabled===true})
    }).catch(e=>{if(!controller.signal.aborted)setDestinations({items:[],loading:false,error:e.message,runtime_enabled:false})})
    return()=>controller.abort()
  },[channels,destinationRefresh])
  const reloadDestinations=()=>{setDestinations(old=>({...old,loading:true,error:''}));setDestinationRefresh(n=>n+1)}
  const reportEditor=useCallback(value=>setEditor(value),[])
  const fullPage=editor||Boolean(history)||Boolean(channels)
  useEffect(()=>{onEditorChange?.(fullPage);return()=>onEditorChange?.(false)},[fullPage,onEditorChange])
  function openPost(row,language){setError('');setNotice('');setPost({row,language});reloadDestinations();reloadSocial()}
  const postPlatforms=post?normalizePublishingPlatforms(post.row.contents?.find(c=>c.language===post.language)?.platforms):[]
  const postStates=postPlatforms.map(platform=>({platform,...publishingDestinationState(post?.language,platform,destinations,social)}))
  const postReady=destinations.runtime_enabled===true&&postStates.length>0&&postStates.every(state=>state.state==='ready'&&(state.platform==='telegram'||social.publishing_enabled===true))
  function closePost(){if(!lock.current){setPost(null);setError('')}}
  async function confirmPost(){
    if(lock.current||!post||!postReady)return
    lock.current=true;setBusy(true);setError('')
    try{
      const {key,id}=requestId(post.row.id,post.language)
      const data=await eventRequest(`/api/admin/telegram-events/${encodeURIComponent(post.row.id)}/post-now`,{method:'POST',body:{language:post.language,request_id:id}})
      if(!data.queued||!data.job_id)throw new Error('Queue response not confirmed. Retry uses the same request ID.')
      clearRequest(key);setNotice(`Post queued for ${eventLanguages.find(l=>l.code===post.language)?.name}. Check Action History for delivery status.`);setPost(null)
    }catch(e){setError(`${e.message}. Retry uses the same request ID; check Action History if unsure.`)}finally{lock.current=false;setBusy(false)}
  }
  return <div className="te-shell">
    <div ref={background} hidden={Boolean(history||channels)} aria-hidden={channels||history||post?true:undefined}>
      {notice&&!editor&&<p role="status" className="te-note">{notice} <button type="button" onClick={()=>setNotice('')}>Dismiss</button></p>}
      <TelegramEventTab onEditorChange={reportEditor} onChannels={setChannels} onHistory={setHistory} onPostNow={openPost} destinations={destinations} onReloadDestinations={reloadDestinations} social={social} onReloadSocial={reloadSocial}/>
    </div>
    {history&&<TelegramEventMultiHistory language={history} onBack={()=>setHistory(null)}/>}
    {channels&&<TelegramEventDestinations language={channels} onBack={()=>setChannels(null)}/>}
    {post&&<div className="te-overlay" onKeyDown={e=>{if(e.key==='Escape')closePost()}}><section className="te-modal" role="dialog" aria-modal="true" aria-labelledby="te-post-title"><header className="te-head"><h2 id="te-post-title">Post Now</h2><button type="button" autoFocus disabled={busy} onClick={closePost}>Close</button></header><p>Queue <strong>{post.row.name}</strong> for the {eventLanguages.find(l=>l.code===post.language)?.name} selected destinations?</p><div className="te-note">{postStates.map(state=><p key={state.platform}>{publishingPlatforms.find(p=>p.id===state.platform)?.name}: {state.state==='ready'?`${state.ready}/${state.total} ready`:state.state}</p>)}{!postReady&&<p role="alert">Publishing is not ready. <button type="button" disabled={busy} onClick={()=>{reloadDestinations();reloadSocial()}}>Retry check</button></p>}</div><p>Jobs use current saved destinations when queued. Each destination has its own delivery record.</p><p className="te-note">This creates a separate manual post. Your weekly or specific-date schedule will not change.</p>{error&&<p className="te-error" role="alert">{error}</p>}<div className="te-actions"><button type="button" disabled={busy} onClick={closePost}>Cancel</button><button type="button" disabled={busy||!postReady} className="te-primary" onClick={confirmPost}>{busy?'Queuing…':error?'Retry same request':'Confirm Post Now'}</button></div></section></div>}
  </div>
}
