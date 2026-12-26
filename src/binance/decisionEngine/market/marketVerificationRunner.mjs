import {buildMarketVerificationReport} from './marketVerificationReport.mjs';
export async function runMarketVerification({probe,offlinePassed=false,requirePublic=true}={}) {
 if(typeof probe!=='function'||typeof requirePublic!=='boolean') throw Error('INVALID_VERIFICATION_CONFIG');
 let evidence=null;
 if(offlinePassed===true){
  try {evidence=await probe();} catch(error){evidence=error?.diagnostics??{};}
  evidence=evidence??{};
 }
 const report=buildMarketVerificationReport({offlinePassed,publicEvidence:evidence});
 const passed=report.offlineStatus==='PASSED'&&(report.publicStatus==='VERIFIED'||(!requirePublic&&report.publicStatus==='BLOCKED'));
 return Object.freeze({...report,exitCode:passed?0:1});
}
