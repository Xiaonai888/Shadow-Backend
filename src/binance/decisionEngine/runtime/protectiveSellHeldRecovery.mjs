// A durable claim is not proof of exchange acceptance or rejection.
export function protectiveSellHeldRecovery({claim,plan,accountId}={}){
 if(!plan||!claim||claim.order_id!==plan.id||claim.account_id!==accountId)return Object.freeze({status:'CLAIM_UNVERIFIED',executionAllowed:false});
 return Object.freeze({status:'RECOVERY_LOOKUP_REQUIRED',orderId:plan.id,symbol:plan.symbol,executionAllowed:false});
}
