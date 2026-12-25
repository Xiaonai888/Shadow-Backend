import {units} from './demoRiskLimitBound.mjs';
// Read-only comparison; cannot prove a database reservation was committed.
export function matchLimitReservation(draft,row){try{
 const match=draft?.status==='DRAFT_ONLY'&&draft.executionAllowed===false&&draft.type==='LIMIT'&&draft.side==='BUY'&&row?.state==='RESERVED'&&row.account_id===draft.accountId&&row.id===draft.id&&row.symbol===draft.symbol&&row.side===draft.side&&units(row.quantity)===units(draft.quantity)&&row.order_type==='LIMIT'&&units(row.limit_price)===units(draft.price)&&units(row.reserved_quote)===units(draft.reservedQuote);
 return {status:match?'MATCH_ONLY':'RECONCILIATION_REQUIRED',executionAllowed:false};
 }catch{return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};}}
