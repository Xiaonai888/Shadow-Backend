export function createRecoveryCredentials({client,vault}) {
 return async id=>{
  if(typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))throw Error('INVALID_ACCOUNT');
  const {data,error}=await client.schema('public').from('binance_bot_accounts').select('id,connected,credentials').eq('id',id).maybeSingle();
  if(error||data?.id!==id||data.connected!==true||typeof data.credentials!=='string')throw Error('ACCOUNT_UNAVAILABLE');
  const c=vault.open(id,data.credentials);
  if(typeof c?.apiKey!=='string'||!c.apiKey||typeof c.secret!=='string'||!c.secret)throw Error('INVALID_CREDENTIALS');
  return {apiKey:c.apiKey,secret:c.secret};
 };
}
