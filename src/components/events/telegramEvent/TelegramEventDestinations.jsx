import React,{useEffect,useRef,useState} from 'react'
import {eventLanguages} from '../../../services/telegramEventAdminApi'
import {eventDestinationsApi,destinationFields,destinationCount} from '../../../services/telegramEventDestinationsApi'
import {EventPlatformIcon} from './TelegramEventPlatformIcons'
import TelegramEventSocialPlatformPicker from './TelegramEventSocialPlatformPicker'
import TelegramEventMultiSocialAccount from './TelegramEventMultiSocialAccount'
import TikTokAccountManager from '../../socialPromotion/TikTokAccountManager'
import './telegramEvent.css'
import './telegramEventDestinations.css'

export default function TelegramEventDestinations({language='km',onBack}){
  const [selected,setSelected]=useState(()=>eventLanguages.some(l=>l.code===language)?language:'km')
  const [platform,setPlatform]=useState('telegram')
  const [socialLocked,setSocialLocked]=useState(false)
  const [items,setItems]=useState([])
  const [config,setConfig]=useState({})
  const [form,setForm]=useState(null)
  const [loading,setLoading]=useState(true)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [refresh,setRefresh]=useState(0)
  const lock=useRef(false)
  const mounted=useRef(false)
  const base=items.find(r=>r.language===selected)
  const original=destinationFields(base)
  const dirty=Boolean(form&&base&&(form.channel.trim()!==original.channel||form.group.trim()!==original.group))
  const count=form?Number(Boolean(form.channel.trim()))+Number(Boolean(form.group.trim())):0
  const canSave=Boolean(base&&form&&!loading&&!busy&&(dirty||count>0)&&(count===0||config.bot_configured===true))
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  useEffect(()=>{
    const controller=new AbortController()
    setLoading(true);setError('');setNotice('');setItems([]);setForm(null)
    eventDestinationsApi.list(controller.signal).then(data=>{
      if(controller.signal.aborted)return
      if(!Array.isArray(data.items))throw new Error('Invalid destination settings response')
      setItems(data.items);setConfig({bot_configured:data.bot_configured===true,runtime_enabled:data.runtime_enabled===true})
    }).catch(e=>{if(!controller.signal.aborted)setError(e.message)}).finally(()=>{if(!controller.signal.aborted)setLoading(false)})
    return()=>controller.abort()
  },[refresh])
  useEffect(()=>{setForm(base?destinationFields(base):null)},[base])
  useEffect(()=>{if(!dirty&&!busy)return;const warn=e=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[dirty,busy])
  const discard=()=>!socialLocked&&!lock.current&&(!dirty||window.confirm('Discard unsaved Telegram settings?'))
  function change(code){if(code===selected||!discard())return;setSelected(code);setError('');setNotice('')}
  function patch(key,value){setForm(old=>({...old,[key]:value}));setNotice('')}
  async function save(e){
    e.preventDefault();if(lock.current||!canSave)return
    if(dirty&&(original.channel||original.group)&&!window.confirm('Update publishing destinations? Active events will use the new settings for future posts. Pending posts to changed destinations may be skipped.'))return
    lock.current=true;setBusy(true);setError('');setNotice('')
    try{
      const result=await eventDestinationsApi.save(selected,{...form,updated_at:base.updated_at})
      if(!result.item||result.item.language!==selected)throw new Error('Destination save not confirmed. Reload before retrying.')
      if(mounted.current){setItems(old=>old.map(r=>r.language===selected?result.item:r));setNotice('Telegram destinations saved and verified.')}
    }catch(e){if(mounted.current)setError(e.message)}finally{lock.current=false;if(mounted.current)setBusy(false)}
  }
  return <section className="te-shell te-destinations">
    <header className="te-head"><div><button type="button" className="te-back" disabled={busy||socialLocked} onClick={()=>{if(discard())onBack?.()}}>‹ Back</button><h2>Social Connections</h2><p>Manage publishing destinations by language.</p></div></header>
    <TelegramEventSocialPlatformPicker selected={platform} disabled={busy||socialLocked} onChange={value=>{if(discard())setPlatform(value)}}/>
    <div className="te-languages" aria-label="Destination language">{eventLanguages.map(l=>{const item=items.find(r=>r.language===l.code);return <button type="button" key={l.code} disabled={busy||socialLocked||(platform==='telegram'&&loading)} className={`te-language ${selected===l.code?'selected':''}`} aria-pressed={selected===l.code} onClick={()=>change(l.code)}><span className="te-flag">{l.flag}</span><span><strong>{l.name}</strong><small>{platform==='telegram'?(item?`${destinationCount(item)}/2 destinations`:'Not loaded'):'Shared connections'}</small><TelegramEventSocialPlatformPicker compact/></span></button>})}</div>
    {platform==='tiktok'?<TikTokAccountManager onBusyChange={setSocialLocked}/>:platform!=='telegram'?<TelegramEventMultiSocialAccount language={selected} platform={platform} onBusyChange={setSocialLocked}/>:<div className="te-panel"><header className="te-head"><div><h3>Telegram Settings · {eventLanguages.find(l=>l.code===selected)?.name}</h3><p>One channel and one group. Both are optional.</p></div><EventPlatformIcon platform="telegram" size={30}/></header>
    <div className="te-note"><strong>Event Bot: {loading?'Checking…':config.bot_configured?'Configured':'Not connected'}</strong><p>Automatic publishing: {loading?'Checking…':config.runtime_enabled?'Enabled':'Disabled'}</p><small>Bot membership and posting permissions are checked on Save.</small></div>
    {error&&<div className="te-error" role="alert">{error} <button type="button" disabled={busy||loading} onClick={()=>{if(discard())setRefresh(n=>n+1)}}>Reload</button></div>}
    {loading?<p role="status">Loading Telegram settings…</p>:form&&base?<form className="te-destination-form" onSubmit={save}>
      <label><span className="te-destination-heading">Telegram Channel <small>Optional</small></span><input value={form.channel} maxLength={512} disabled={busy} onChange={e=>patch('channel',e.target.value)} placeholder="https://t.me/channel or -100…" autoComplete="off"/><small>{base.channel_name?`Saved: ${base.channel_name}${base.enabled?'':' (disabled)'}`:'No channel saved'}</small></label>
      <label><span className="te-destination-heading">Telegram Group <small>Optional</small></span><input value={form.group} maxLength={512} disabled={busy} onChange={e=>patch('group',e.target.value)} placeholder="https://t.me/group or numeric chat ID" autoComplete="off"/><small>{base.group_name?`Saved: ${base.group_name}`:'No group saved'}</small></label>
      <div className="te-note"><strong>{count}/2 publishing destinations</strong><p>{count===2?'Send to Channel and Group':form.channel.trim()?'Send to Channel only':form.group.trim()?'Send to Group only':'No destination configured'}</p><small>Private invite links are not supported; enter the numeric chat ID. Clearing a field removes that destination on Save.</small></div>
      {notice&&<p role="status">{notice}</p>}
      <div className="te-actions"><button type="button" disabled={busy||!dirty} onClick={()=>{setForm(destinationFields(base));setError('');setNotice('')}}>Reset</button><button type="submit" className="te-primary" disabled={!canSave}>{busy?'Verifying & saving…':dirty?'Save Settings':'Verify & Save'}</button></div>
    </form>:<p className="te-note">Settings not available for this language. Reload after the backend integration is deployed.</p>}
    </div>}
  </section>
}
