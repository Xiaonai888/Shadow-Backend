import {createHash} from 'node:crypto';
export function orderIntent({accountId,decisionId,symbol,side,quantity}) {
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId??'')||typeof decisionId!=='string'||!/^[\w-]{1,100}$/.test(decisionId)||! /^[A-Z0-9]{5,20}$/.test(symbol??'')||!['BUY','SELL'].includes(side)||typeof quantity!=='string'||! /^\d{1,16}(\.\d{1,16})?$/.test(quantity)||!/[1-9]/.test(quantity))throw Error('INVALID_INTENT');
 const id='shd_'+createHash('sha256').update(JSON.stringify([accountId.toLowerCase(),decisionId])).digest('hex').slice(0,32);
 return Object.freeze({accountId:accountId.toLowerCase(),decisionId,symbol,side,quantity,id});
}
