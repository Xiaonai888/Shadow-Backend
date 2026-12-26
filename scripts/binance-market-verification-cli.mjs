import { runMarketVerification } from '../src/binance/decisionEngine/market/marketVerificationRunner.mjs';
import { formatMarketVerificationSummary } from '../src/binance/decisionEngine/market/marketVerificationSummary.mjs';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
export async function executeVerification({probe, offlineResult, strict='true', writeSummary=()=>{}}={}) {
 if (!['true','false'].includes(strict) || !['success','failure','cancelled','skipped'].includes(offlineResult)) throw Error('INVALID_CI_INPUT');
 const report=await runMarketVerification({probe,offlinePassed:offlineResult==='success',requirePublic:strict==='true'});
 writeSummary(formatMarketVerificationSummary(report));
 return report;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 try {
 const {verifySpotTestnetMarket}=await import('./binance-testnet-market-check.mjs');
 const report=await executeVerification({probe:verifySpotTestnetMarket,offlineResult:process.env.OFFLINE_RESULT,strict:process.env.REQUIRE_PUBLIC_VERIFICATION,writeSummary:s=>{if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,s);}});
 console.log(JSON.stringify(report)); process.exitCode=report.exitCode;
 }catch{console.error('MARKET_VERIFICATION_CLI_FAILED');process.exitCode=1;}
}
