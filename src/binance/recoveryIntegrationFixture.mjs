export const reservation = Object.freeze({id:'shd_'+'a'.repeat(32),account_id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',symbol:'BTCUSDT',side:'BUY',state:'UNKNOWN',quantity:'1'});
export function recoveryFixture({fail,rows=[reservation]}={}) {
 const calls=[]; let now=0;
 const step=(name,status)=>async scope=>{calls.push({name,scope});if(fail===name)throw Error('simulated outage');return {status,executionAllowed:false};};
 return {calls,advance:()=>{now+=300001;},dependencies:{clock:()=>now,store:{pending:async()=>{calls.push({name:'pending'});return rows;}},accounting:{run:step('accounting','ACCOUNTED')},ingest:{run:step('ingest','RECORDED')},verify:step('verify','VERIFIED'),release:step('release','RELEASED')}};
}
