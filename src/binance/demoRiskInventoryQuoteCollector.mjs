import {previewRiskQuoteBatch} from './demoRiskQuoteBatchPreview.mjs';
export function createDemoRiskInventoryQuoteCollector({inventoryFor,marketFor,clock=Date.now}){
 return async intent=>{
  if(!/^[A-Z0-9]{2,16}USDT$/.test(intent?.symbol))throw Error('INVALID_SYMBOL');
  const inventory=await inventoryFor(intent.accountId);
  if(inventory.accountId!==intent.accountId||inventory.overflow!==false)throw Error('INVALID_INVENTORY');
  const symbols=[...new Set([...inventory.positions.map(p=>p.symbol),intent.symbol])];
  const batch=await previewRiskQuoteBatch(symbols,marketFor,clock);
  const after=await inventoryFor(intent.accountId);
  const now=clock();
  if(after.accountId!==intent.accountId||after.overflow!==false||JSON.stringify(after.positions)!==JSON.stringify(inventory.positions)||inventory.at>now||now-inventory.at>15000||batch.quotes.some(q=>q.observedAt>now||now-q.observedAt>15000))throw Error('INVENTORY_CHANGED_OR_STALE');
  return {accountId:intent.accountId,positions:after.positions,quotes:batch.quotes,at:Math.min(inventory.at,...batch.quotes.map(q=>q.observedAt)),complete:false,executionAllowed:false};
 };
}
