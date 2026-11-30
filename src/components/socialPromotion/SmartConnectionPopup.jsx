import React,{useEffect,useRef} from 'react'
import {createPortal} from 'react-dom'
import './socialOAuthLinkPopup.css'
const labels={facebook:'Facebook',instagram:'Instagram',threads:'Threads',tiktok:'TikTok'}
export default function SmartConnectionPopup({platform,reconnect=false,onWeb,onCopy,onClose}){
  const dialog=useRef(null)
  useEffect(()=>{const node=dialog.current;if(node&&!node.open)node.showModal();return()=>{if(node?.open)node.close()}},[])
  return createPortal(<dialog ref={dialog} className="sol-dialog" style={{position:'fixed',inset:'auto 0 0',margin:'0 auto',borderRadius:'16px 16px 0 0',width:'min(540px,100%)'}} aria-labelledby="smart-connection-title" onCancel={e=>{e.preventDefault();onClose()}}><div className="sol-body"><header className="sol-header"><div><h3 id="smart-connection-title">{reconnect?'Reconnect':'Connect'} {labels[platform]}</h3><small>Choose how you want to connect your account.</small></div><button type="button" aria-label="Close" onClick={onClose}>×</button></header><button type="button" className="sol-primary" onClick={onWeb}><strong>Continue with Web</strong><small>Connect using your browser</small></button>{onCopy&&!reconnect&&<button type="button" onClick={onCopy}><strong>Copy connection link</strong><small>Connect using another browser or device</small></button>}<small>{platform==='instagram'?'Connect through a linked Facebook Page. ':''}App connection is available only when supported by the official authorization flow. Use Web for now.</small>{reconnect&&<small>Sign in with the same account to restore the existing connection.</small>}</div></dialog>,document.body)
}
