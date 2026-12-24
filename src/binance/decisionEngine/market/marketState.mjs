import {CandleStore} from './candleStore.mjs';
import {QuoteStore} from './quoteStore.mjs';
import {intervalMs,timestamp} from './marketTypes.mjs';
export class MarketState {
 #candles;#quotes;#connected=false;#generation=0;#symbols;#gaps=new Set();
 constructor(config){this.#symbols=[...config.symbols];this.#candles=new CandleStore(config);this.#quotes=new QuoteStore(config);}
 connect(){this.disconnect();this.#connected=true;return this.#generation;}
 disconnect(){this.#connected=false;this.#generation++;this.#quotes.clear();this.#gaps.clear();for(const s of this.#symbols)for(const i of ['5m','15m','1h','4h'])this.#candles.clear(s,i);}
 #guard(g){if(!this.#connected||g!==this.#generation)throw new Error('STALE_SESSION');}
 candle(g,c,now){this.#guard(g);const key=`${c.symbol}:${c.interval}`;try{return this.#candles.ingest(c,now);}catch(e){if(['CANDLE_GAP','OUT_OF_ORDER_OR_CONFLICT'].includes(e.message)){this.#gaps.add(key);this.#candles.clear(c.symbol,c.interval);}throw e;}}
 resetSeries(g,s,i){this.#guard(g);this.#candles.clear(s,i);this.#gaps.delete(`${s}:${i}`);}
 quote(g,q,now){this.#guard(g);return this.#quotes.ingest(q,now);}
 readiness({symbol,interval,nowMs,minCandles}){timestamp(nowMs);if(!Number.isInteger(minCandles)||minCandles<2||minCandles>300)throw new Error('INVALID_WARMUP');if(!this.#connected)return {ok:false,reason:'DISCONNECTED'};if(this.#gaps.has(`${symbol}:${interval}`))return {ok:false,reason:'CANDLE_REPAIR_REQUIRED'};const q=this.#quotes.read(symbol,nowMs);if(!q.ok)return q;const candles=this.#candles.snapshot(symbol,interval);if(candles.length<minCandles)return {ok:false,reason:'WARMUP_REQUIRED'};const expected=Math.floor(nowMs/intervalMs(interval))*intervalMs(interval)-1;if(candles.at(-1).closeMs!==expected)return {ok:false,reason:'CANDLE_NOT_CURRENT'};return {ok:true,quote:q.quote,candles};}
}
