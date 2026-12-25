const statuses=new Set(['MARKET_DATA_VALID','STOPPED','INVALID_MARKET_DATA','INVALID_SCOPE','ACCESS_BLOCKED','RATE_LIMITED','UPSTREAM_UNAVAILABLE','HTTP_REJECTED','NETWORK_UNAVAILABLE']);
export function createScannerDiagnosticBuffer(){
 const items=new Map();
 return Object.freeze({record(item){if(typeof item?.symbol!=='string'||!/^[A-Z0-9]{2,16}USDT$/.test(item.symbol)||!statuses.has(item.status)||!Number.isInteger(item.requests)||item.requests<0||item.requests>2)return;
 items.delete(item.symbol);items.set(item.symbol,Object.freeze({symbol:item.symbol,status:item.status,requests:item.requests}));if(items.size>20)items.delete(items.keys().next().value);},
 clear(){items.clear();},snapshot(){return Object.freeze([...items.values()]);}});
}
