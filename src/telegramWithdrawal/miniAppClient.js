import { mountWithdrawalPayment } from './paymentView.js';
import { compressReceipt, uploadReceiptDirect } from './receiptImage.js';
import { parseWithdrawalStart } from './miniAppStart.js';
const root=document.getElementById('withdrawal-root');
const tg=window.Telegram?.WebApp;
async function request(path,body){
 const response=await fetch(new URL('../api/'+path,import.meta.url),{method:'POST',credentials:'omit',cache:'no-store',headers:{'Content-Type':'application/json','X-Telegram-Init-Data':tg.initData},body:JSON.stringify(body)});
 const data=await response.json().catch(()=>null);
 if(!response.ok||data?.ok!==true)throw Error(data?.message||'Unable to complete request. Check status before retrying.');
 return data;
}
async function start(){
 if(!tg?.initData)throw Error('Open this payment form inside Telegram.');
 tg.ready();tg.expand();
 const {id,mode}=parseWithdrawalStart(tg.initDataUnsafe?.start_param);
 const state=await request('context',{id,mode});
 if(state.withdrawal?.id!==id)throw Error('Withdrawal mismatch.');
 root.replaceChildren();
 mountWithdrawalPayment(root,{withdrawal:state.withdrawal,mode,compressImage:compressReceipt,close:()=>tg.close(),
 rejectWithdrawal:async ({reason})=>request('reject',{id,reason}),
 submitPayment:async ({receipt,reference,note,transferred})=>{
 if(!transferred)throw Error('Confirm that the transfer has already been made.');
 const prepared=await request('prepare',{id,reference,transferred});
 if(prepared.status==='paid')return prepared;
 if(!prepared.receipt_saved){
 if(!receipt)throw Error('Receipt required. Do not transfer again.');
 await uploadReceiptDirect(receipt,{allowedOrigins:state.uploadOrigins,prepare:body=>request('receipt/init',{id,...body}),finalize:body=>request('receipt/finalize',{id,...body})});
 }
 return request('confirm',{id,note});
 }});
}
start().catch(error=>{root.textContent=error.message;});
