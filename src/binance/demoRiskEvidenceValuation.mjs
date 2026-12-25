const S=10n**18n;
function units(v){if(typeof v!=='string'||!/^\d{1,30}(\.\d{1,18})?$/.test(v))throw Error('INVALID_DECIMAL');const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
const fmt=n=>`${n/S}.${String(n%S).padStart(18,'0')}`;
export function calculateEvidenceValuation(positions,quotes){let total=0n;for(const p of positions){const quantity=units(p.quantity),cost=units(p.cost_quote),price=units(quotes.get(p.symbol)?.upperPrice);if(quantity<=0n||price<=0n)throw Error('INVALID_VALUE');const value=(quantity*price+S-1n)/S;total+=value>cost?value:cost;}return fmt(total);}
