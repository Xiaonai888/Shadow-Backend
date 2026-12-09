import {randomBytes} from 'node:crypto'

// Fixed server configuration only; never use a query/body parameter as a redirect target.
export function socialOAuthAdminReturnUrl(env=process.env){
  const value=env.SOCIAL_OAUTH_ADMIN_RETURN_URL
  if(typeof value!=='string'||!value||value.length>2048)return null
  try{
    const url=new URL(value)
    if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash||url.href!==value)return null
    return url
  }catch{return null}
}
const escapeHtml=value=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))

export function renderSocialOAuthLinkResult(res,{review=false,env=process.env}={}){
  const target=socialOAuthAdminReturnUrl(env)
  const message=review?'Authorization received. Return to Shadow Admin and review the accounts before saving.':'Authorization did not complete. Return to Shadow Admin and try again.'
  let action='<p>You may close this tab.</p>', script=''
  if(target){
    action=`<p><a href="${escapeHtml(target.href)}" rel="noreferrer">Return to Shadow Admin</a></p><p>You may close this tab.</p>`
    const nonce=randomBytes(18).toString('base64')
    res.set('Content-Security-Policy',`default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`)
    // A wake-up hint only. Admin must fetch verified session status, not trust this message.
    // No attempt ID, state, token, code or provider text is passed. Do not close the tab
    // automatically until the Admin listener and recovery UX are integrated.
    const origin=JSON.stringify(target.origin).replace(/</g,'\\u003c')
    script=`<script nonce="${nonce}">try{if(window.opener){window.opener.postMessage({type:'SHADOW_SOCIAL_OAUTH_RETURN'},${origin});}}catch{}</script>`
  }
  return res.status(200).type('text/html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Shadow Social Connection</title><main><h1>Shadow Social Connection</h1><p>${message}</p>${action}</main>${script}</html>`)
}
