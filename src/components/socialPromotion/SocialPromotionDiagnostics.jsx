import React,{useEffect,useRef,useState} from 'react'
import {diagnosticsApi as api} from '../../services/socialPromotionDiagnosticsApi.js'
import './socialPromotionDiagnostics.css'
const date=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString('en-GB',{timeZone:'Asia/Phnom_Penh'}):'—'
const fields=[['stage','Stage'],['code','Error code'],['reason','Reason'],['sourceFile','Source file'],['functionName','Function'],['firstSeen','First seen'],['lastSeen','Last seen']]
const sampleFields=['traceId','jobId','language','page','status']
const show=v=>v==null?'—':String(v)
export default function SocialPromotionDiagnostics({onBack}){
 const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[page,setPage]=useState(1)
 const pending=useRef(null)
 async function run(action){
  if(pending.current)return
  const ctrl=new AbortController();pending.current=ctrl;setBusy(true);setError('')
  try{await action(ctrl.signal)}catch(e){if(!ctrl.signal.aborted)setError(e.message)}finally{if(pending.current===ctrl){pending.current=null;setBusy(false)}}
 }
 async function load(signal,refresh=false){const r=await api.snapshot(signal,{refresh});if(!signal.aborted){setData(r);setPage(1)}}
 useEffect(()=>{run(load);return()=>{pending.current?.abort();pending.current=null}},[])
 const groups=Array.isArray(data?.groups)?data.groups.slice(0,100):[]
 const enabled=data?.settings?.enabled===true
 const summary=data?.summary||{}
 return <><header className="sp-heading"><div className="sp-inline"><button type="button" aria-label="Back" onClick={onBack} disabled={busy}>{'<'}</button><div><h2>Diagnostics</h2><p>Update Today · Social Promotion</p></div></div></header>
 <section className="sp-panel sp-stack"><div className="sp-heading"><div><h3>Enable Diagnostics</h3><small>Monitor automatic publishing execution</small></div><button type="button" role="switch" aria-checked={enabled} aria-label="Enable Diagnostics" className={`spd-switch ${enabled?'on':''}`} disabled={busy||!data} onClick={()=>run(async signal=>{await api.setEnabled(!enabled,signal);await load(signal,true)})}><span/></button></div>
 <div className="spd-grid">{[['Status',data?(enabled?'Monitoring':'Disabled'):'Unavailable'],['Auto stop','24 hours'],['Auto delete reports','7 days'],['Error group limit','100'],['Samples per group','3'],['Expires at',date(data?.settings?.expiresAt)]].map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div></section>
 {error&&<p className="sp-error" role="alert">{error}</p>}
 <section className="sp-panel sp-stack"><div className="sp-heading"><h3>Execution Summary</h3><div className="sp-inline"><button disabled={busy} onClick={()=>run(signal=>load(signal,true))}>Refresh</button><button disabled={busy||!data} onClick={()=>run(async signal=>{const blob=await api.exportExcel(signal);if(signal.aborted)return;const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='update-today-diagnostics.xlsx';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)})}>Download Excel</button></div></div>
 <div className="spd-grid">{[['Unique errors','uniqueErrors'],['Overflow','overflow']].map(([label,key])=><div key={key}><small>{label}</small><strong>{show(summary[key])}</strong></div>)}</div>
 {Array.isArray(data?.stages)&&data.stages.map((s,i)=><div className="sp-record" key={i}><strong>{show(s.stage)}</strong><span>{show(s.status)} · {show(s.count)}</span></div>)}
 </section><section className="sp-panel sp-stack"><h3>Error Groups</h3>{busy&&<p role="status">Loading…</p>}{!busy&&!groups.length&&<p>{data?'No error groups recorded.':'Reports unavailable.'}</p>}
 {groups.slice((page-1)*20,page*20).map((g,i)=><details className="spd-group" key={g.id||i}><summary><strong>{show(g.code)} · {show(g.stage)}</strong><span>{show(g.occurrences)}×</span></summary><dl>{fields.map(([k,label])=><React.Fragment key={k}><dt>{label}</dt><dd>{k.endsWith('Seen')?date(g[k]):show(g[k])}</dd></React.Fragment>)}<dt>Affected pages</dt><dd>{Array.isArray(g.pages)?g.pages.join(', '):'—'}</dd><dt>Languages</dt><dd>{Array.isArray(g.languages)?g.languages.join(', '):'—'}</dd></dl>{(Array.isArray(g.samples)?g.samples.slice(0,3):[]).map((sample,j)=><details key={j}><summary>Sample trace {j+1}</summary><dl>{sampleFields.map(k=><React.Fragment key={k}><dt>{k}</dt><dd>{show(sample[k])}</dd></React.Fragment>)}</dl>{(Array.isArray(sample.steps)?sample.steps:[]).map((step,k)=><div className="spd-step" key={k}><strong>{show(step.stage)} · {show(step.status)}</strong><small>{show(step.code)} · {show(step.at)}</small><small>{show(step.sourceFile)} · {show(step.functionName)}</small></div>)}</details>)}</details>)}
 <div className="sp-heading"><small>{groups.length} / 100 groups</small><div className="sp-inline"><button disabled={busy||page===1} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page}</span><button disabled={busy||page*20>=groups.length} onClick={()=>setPage(p=>p+1)}>Next</button></div></div></section></>
}
