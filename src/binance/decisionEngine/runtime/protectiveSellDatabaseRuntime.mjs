import {createProtectiveSellClaimReader} from './protectiveSellClaimReader.mjs';
import {createProtectiveSellRuntimeComposition} from './protectiveSellRuntimeComposition.mjs';
export function createProtectiveSellDatabaseRuntime({client,enabled=()=>false,isolatedStaging=()=>false}={}){
 if(typeof client?.schema!=='function'||typeof enabled!=='function'||typeof isolatedStaging!=='function')throw Error('INVALID_DATABASE_RUNTIME');
 let stopped=false;
 const active=()=>!stopped&&enabled()===true&&isolatedStaging()===true;
 const runtime=createProtectiveSellRuntimeComposition({enabled:active,isolatedStaging:active,readClaim:createProtectiveSellClaimReader({client,enabled:active}),rpc:async(name,args)=>{if(!active()||name!=='binance_bot_authorize_protective_sell_dispatch')throw Error('RPC_BLOCKED');return client.schema('public').rpc(name,args);}});
 return Object.freeze({stage:runtime.stage,recover:runtime.recover,revoke(){stopped=true;runtime.revoke();}});
}
