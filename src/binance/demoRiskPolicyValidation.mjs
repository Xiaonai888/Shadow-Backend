const decimal = v => {
 if(typeof v !== 'string' || !/^\d{1,16}(\.\d{1,16})?$/.test(v)) throw Error('INVALID_DECIMAL');
 const [a,b='']=v.split('.'); return BigInt(a)*10n**16n+BigInt(b.padEnd(16,'0'));
};
export {decimal as riskUnits};
export function validateDemoRiskPolicy(p){
 try {
 if(p?.enabled!==true || !Array.isArray(p.symbols) || p.symbols.length<1 || p.symbols.length>20 || new Set(p.symbols).size!==p.symbols.length || !p.symbols.every(s=>typeof s==='string' && /^[A-Z0-9]{2,16}USDT$/.test(s))) return false;
 const order=decimal(p.maxOrderQuote), symbol=decimal(p.maxExposureQuote), portfolio=decimal(p.maxPortfolioQuote);
 return order>0n && order<=symbol && symbol<=portfolio;
 }catch{return false;}
}
