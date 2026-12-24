import {symbolOf,timestamp,amount} from './marketTypes.mjs';
import {checkFreshness} from '../core/freshness.mjs';
export class QuoteStore {
 #quotes=new Map();#symbols;#age;#future;
 constructor({symbols,maxAgeMs,maxFutureMs=0}){if(!Array.isArray(symbols)||symbols.length<1||symbols.length>20||!Number.isSafeInteger(maxAgeMs)||maxAgeMs<=0||!Number.isSafeInteger(maxFutureMs)||maxFutureMs<0)throw new Error('INVALID_CONFIG');this.#symbols=new Set(symbols.map(symbolOf));this.#age=maxAgeMs;this.#future=maxFutureMs;}
 ingest(q,nowMs){if(!this.#symbols.has(symbolOf(q.symbol)))throw new Error('SYMBOL_NOT_ALLOWED');timestamp(q.eventMs);timestamp(nowMs);if(amount(q.bid)>amount(q.ask))throw new Error('CROSSED_QUOTE');const f=checkFreshness({eventMs:q.eventMs,nowMs,maxAgeMs:this.#age,maxFutureMs:this.#future});if(!f.ok)throw new Error(f.reason);const old=this.#quotes.get(q.symbol);if(old&&q.eventMs<=old.eventMs)throw new Error('NON_MONOTONIC_QUOTE');this.#quotes.set(q.symbol,Object.freeze({symbol:q.symbol,bid:q.bid,ask:q.ask,eventMs:q.eventMs}));}
 read(symbol,nowMs){const q=this.#quotes.get(symbol);if(!q)return {ok:false,reason:'MISSING_QUOTE'};const f=checkFreshness({eventMs:q.eventMs,nowMs,maxAgeMs:this.#age,maxFutureMs:this.#future});return f.ok?{ok:true,quote:q,ageMs:f.ageMs}:f;}
 clear(){this.#quotes.clear();}
}
