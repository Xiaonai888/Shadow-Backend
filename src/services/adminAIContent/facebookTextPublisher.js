// Credentials resolver must revalidate the exact connection and scope immediately before sending.
export function createFacebookTextPublisher({resolveCredentials,graphVersion,fetchImpl=globalThis.fetch,canPublish=()=>true}={}){
 if(typeof resolveCredentials!=='function'||!/^v\d{1,2}\.\d$/.test(graphVersion||'')||typeof fetchImpl!=='function'||typeof canPublish!=='function')throw new TypeError('AIC_FACEBOOK_CONFIG');
 return async job=>{
  if(job.image_key!==null||typeof job.message!=='string'||!job.message.trim()||job.message.length>25000)throw Error('AIC_TEXT_ONLY');
  // Recheck live flags both before and after the async credentials lookup.
  // Disabled/revoked jobs never reach the external provider.
  if(!await canPublish())throw Error('AIC_PUBLISH_DISABLED');
  const c=await resolveCredentials(job);
  if(c?.connectionId!==job.connection_id||c?.language!==job.language||!/^\d{1,40}$/.test(c.externalId||'')||typeof c.token!=='string'||!c.token)throw Error('AIC_CREDENTIALS');
  if(!await canPublish())throw Error('AIC_PUBLISH_DISABLED');
  const response=await fetchImpl(`https://graph.facebook.com/${graphVersion}/${c.externalId}/feed`,{method:'POST',redirect:'error',headers:{Authorization:`Bearer ${c.token}`,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({message:job.message}),signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('AIC_PROVIDER_RESPONSE');return response.json();
 };
}
