import {previewRiskQuote} from './demoRiskQuotePreview.mjs';
export async function previewRiskQuoteBatch(symbols,marketFor,clock=Date.now){
 if(!Array.isArray(symbols)||symbols.length>20||new Set(symbols).size!==symbols.length)throw Error('INVALID_SYMBOLS');
 const quotes=[];
 for(const symbol of symbols)quotes.push(previewRiskQuote(symbol,await marketFor(symbol),clock()));
 if(quotes.some(q=>clock()-q.observedAt>15000))throw Error('STALE_BATCH');
 return {quotes,complete:false,executionAllowed:false};
}
