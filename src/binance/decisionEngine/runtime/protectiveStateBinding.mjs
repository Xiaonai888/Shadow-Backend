const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID=/^shd_[0-9a-f]{32}$/;
const result=status=>Object.freeze({status,executionAllowed:false});
export function createProtectiveStateBinding(client){
 if(typeof client?.schema!=='function')throw Error('INVALID_CLIENT');
 return Object.freeze({async bind({accountId,reservationId}={}){
 if(typeof accountId!=='string'||!UUID.test(accountId)||typeof reservationId!=='string'||!ID.test(reservationId))return result('INVALID_SCOPE');
 try{const {data,error}=await client.schema('public').rpc('binance_bot_bind_protective_state',{p_account:accountId.toLowerCase(),p_reservation:reservationId});
 return result(error?'BINDING_UNAVAILABLE':data===true?'POSITION_BOUND_NOT_ARMED':'BINDING_REJECTED');
 }catch{return result('BINDING_UNAVAILABLE');}
 }});
}
