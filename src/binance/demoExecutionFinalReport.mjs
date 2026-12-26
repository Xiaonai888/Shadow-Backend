// Offline test success is not permission to submit orders.
export function executionFinalReport({plan,exitCode,signal=null,error=null}={}){
 const passed=plan?.ready===true&&exitCode===0&&signal===null&&error===null;
 return Object.freeze({offlineSuitePassed:passed,executionAllowed:false,
 productionWiringVerified:false,postgresConcurrencyVerified:false,testnetVerified:false,
 status:passed?'OFFLINE_SUITE_PASSED':'OFFLINE_SUITE_NOT_VERIFIED'});
}
