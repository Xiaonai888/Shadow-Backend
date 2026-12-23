import {randomUUID} from 'node:crypto';
export function createAccountManager({store,vault,probe}){
 let busy=false;
 const exclusive=async fn=>{if(busy)throw Error('ACCOUNT_BUSY');busy=true;try{return await fn();}finally{busy=false;}};
 const safe=r=>({id:r.id,name:r.name,environment:'SPOT_DEMO',connected:r.connected});
 return {list:async()=> (await store.list()).map(safe),add:input=>exclusive(async()=>{const {name,apiKey,secret,environment}=input??{};if(environment!=='SPOT_DEMO'||typeof name!=='string'||!name.trim()||name.length>80||typeof apiKey!=='string'||!/^[A-Za-z0-9_-]{1,256}$/.test(apiKey)||typeof secret!=='string'||!secret||secret.length>512)throw Error('INVALID_ACCOUNT');if((await store.list()).length>=10)throw Error('ACCOUNT_LIMIT');if(await probe({apiKey,secret})!==true)throw Error('CONNECTION_FAILED');const id=randomUUID();const row={id,name:name.trim(),connected:true,credentials:vault.seal(id,{apiKey,secret})};await store.insert(row);return safe(row);}),disconnect:id=>exclusive(async()=>{await store.disconnect(id);return {id,connected:false};})};
}
