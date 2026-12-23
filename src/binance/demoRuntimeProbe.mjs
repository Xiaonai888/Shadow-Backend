// Credentials remain inside the backend. The injected probe must be the Spot Testnet probe.
export function createRuntimeProbe({client,vault,probe}){
 return async id=>{
  const {data,error}=await client.schema('public').from('binance_bot_accounts').select('id,connected,credentials').eq('id',id).maybeSingle();
  if(error||data?.id!==id||data.connected!==true||typeof data.credentials!=='string')return false;
  const credentials=vault.open(id,data.credentials);
  return (await probe(credentials))===true;
 };
}
