export function normalizeResearchBatchScope(input){
 const {symbols,interval,controls,marketConfig,strategyConfig}=input??{};
 if(!Array.isArray(symbols)||symbols.length<1||symbols.length>10||new Set(symbols).size!==symbols.length||!symbols.every(s=>typeof s==='string'&&/^[A-Z0-9]{2,16}USDT$/.test(s)&&s!=='USDTUSDT')||!['5m','15m','1h','4h'].includes(interval)||controls?.mode!=='SPOT_DEMO'||!['manualStop','entriesPaused','pendingOrder','accountSwitchPending'].every(k=>controls[k]===false)||!marketConfig||!strategyConfig)throw Error('INVALID_BATCH_SCOPE');
 return structuredClone({symbols,interval,controls,marketConfig,strategyConfig});
}
