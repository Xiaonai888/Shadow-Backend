// Explicit staging opt-in. No submission or fallback to legacy reservation.
// One attempted RPC per account/order in this process. A failed/timeout reply
// does not prove that the database did not commit.
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const ORDER=/^shd_[0-9a-f]{32}$/;
const SYMBOL=/^[A-Z0-9]{2,16}USDT$/;
const DECIMAL=/^\d{1,16}(\.\d{1,16})?$/;
const positive=v=>typeof v==='string'&&DECIMAL.test(v)&&/[1-9]/.test(v);
function decimal16(value){const [whole,part='']=value.split('.');return BigInt(whole)*10n**16n+BigInt(part.padEnd(16,'0'));}

export function createDemoRiskProtectedReservation({client,enabled=()=>false}={}) {
  const attempted=new Set();
  const active=()=>{try{return enabled()===true;}catch{return false;}};
  return async (intent,plan)=>{
    try {
      if(!active()||typeof client?.schema!=='function'||intent?.side!=='BUY'||
         !UUID.test(intent.accountId??'')||!ORDER.test(intent.id??'')||
         !SYMBOL.test(intent.symbol??''))return false;
      const values=[intent.quantity,plan?.entryPrice,plan?.stopPrice,plan?.targetPrice];
      if(!values.every(positive))return false;
      const [,entry,stop,target]=values.map(decimal16);
      if(!(stop<entry&&entry<target))return false;
      const account=intent.accountId.toLowerCase();
      const key=`${account}:${intent.id}`;
      if(attempted.has(key)||!active())return false;
      // Hold before the asynchronous RPC: concurrency and network ambiguity
      // must never cause another write in the same runtime.
      attempted.add(key);
      const {data,error}=await client.schema('public').rpc('binance_bot_reserve_demo_risk_protected',{
        p_account:account,p_id:intent.id,p_symbol:intent.symbol,
        p_quantity:values[0],p_entry:values[1],p_stop:values[2],p_target:values[3],
      });
      return active()&&!error&&data===true;
    }catch{return false;}
  };
}
