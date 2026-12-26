export function formatMarketVerificationSummary(report){
 const offline=['PASSED','NOT_VERIFIED'].includes(report?.offlineStatus)?report.offlineStatus:'NOT_VERIFIED';
 const status=['VERIFIED','BLOCKED','FAILED','NOT_RUN'].includes(report?.publicStatus)?report.publicStatus:'FAILED';
 return `## Market verification\nOffline: ${offline}\nPublic Testnet: ${status}${status==='BLOCKED'?' (HTTP 451; not verified)':''}\nTrading authorization: NONE\n`;
}
