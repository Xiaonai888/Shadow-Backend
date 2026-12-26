// Owner-only isolated staging query adapter. No service-role grants.
export function createDraftJournalAdapter({query}) {
 if(typeof query!=='function')throw Error('INVALID_QUERY');
 async function one(sql,args){const r=await query(sql,args);if(r?.rows?.length!==1)throw Error('JOURNAL_UNAVAILABLE');return r.rows[0].value;}
 return Object.freeze({save:async d=>await one('SELECT public.binance_bot_demo_recovery_draft_save($1::uuid,$2::text,$3::jsonb) AS value',[d.accountId,d.id,JSON.stringify(d)])===true,read:async(account,id)=>one('SELECT public.binance_bot_demo_recovery_draft_read($1::uuid,$2::text) AS value',[account,id])});
}
