export function createAccountStore(client){
 const table=()=>client.schema('public').from('binance_bot_accounts');
 const check=({data,error})=>{if(error)throw Error('ACCOUNT_STORE_FAILED');return data;};
 return {async list(){return check(await table().select('id,name,connected').order('created_at').limit(10));},async insert(row){check(await table().insert(row));},async disconnect(id){if(typeof id!=='string'||!/^[0-9a-f-]{36}$/i.test(id))throw Error('INVALID_ID');const rows=check(await table().update({connected:false,credentials:null}).eq('id',id).select('id'));if(rows.length!==1)throw Error('ACCOUNT_NOT_FOUND');}};
}
