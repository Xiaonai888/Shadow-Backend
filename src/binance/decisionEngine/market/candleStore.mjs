import {symbolOf,timestamp,amount,intervalMs} from './marketTypes.mjs';
export class CandleStore {
 #series=new Map(); #symbols; #limit;
 constructor({symbols,limit=300}){if(!Array.isArray(symbols)||symbols.length<1||symbols.length>20||!Number.isInteger(limit)||limit<2||limit>300)throw new Error('INVALID_LIMIT');this.#symbols=new Set(symbols.map(symbolOf));this.#limit=limit;}
 #key(s,i){if(!this.#symbols.has(symbolOf(s)))throw new Error('SYMBOL_NOT_ALLOWED');intervalMs(i);return `${s}:${i}`;}
 ingest(c,nowMs){const key=this.#key(c.symbol,c.interval),step=intervalMs(c.interval);timestamp(nowMs);timestamp(c.openMs);timestamp(c.closeMs);if(c.closed!==true||c.openMs%step!==0||c.closeMs!==c.openMs+step-1||c.closeMs>=nowMs)throw new Error('CANDLE_NOT_CLOSED');const o=amount(c.open),h=amount(c.high),l=amount(c.low),x=amount(c.close);amount(c.volume,true);if(h<o||h<x||l>o||l>x||h<l)throw new Error('INVALID_OHLC');const row=Object.freeze({symbol:c.symbol,interval:c.interval,openMs:c.openMs,closeMs:c.closeMs,open:c.open,high:c.high,low:c.low,close:c.close,volume:c.volume,closed:true});const a=this.#series.get(key)||[];const last=a.at(-1);if(last&&row.openMs<=last.openMs){if(row.openMs===last.openMs&&JSON.stringify(row)===JSON.stringify(last))return 'DUPLICATE';throw new Error('OUT_OF_ORDER_OR_CONFLICT');}if(last&&row.openMs!==last.openMs+step)throw new Error('CANDLE_GAP');a.push(row);if(a.length>this.#limit)a.shift();this.#series.set(key,a);return 'ACCEPTED';}
 snapshot(s,i){return Object.freeze([...(this.#series.get(this.#key(s,i))||[])]);}
 clear(s,i){this.#series.delete(this.#key(s,i));}
}
