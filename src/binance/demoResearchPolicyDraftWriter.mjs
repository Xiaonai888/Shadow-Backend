// Server-only draft writer. Never approves or enables a policy.
export function createDemoResearchPolicyDraftWriter({client,normalize,clock=Date.now}={}) {
 if(typeof client?.from!=='function'||typeof normalize!=='function') throw Error('INVALID_WRITER');
 return async function saveDraft(accountId,policy){
  const now=clock();
  const normalized=normalize({expectedAccountId:accountId,policy,nowMs:now});
  if(normalized.accountId!==accountId||normalized.researchOnly!==true||normalized.executionAllowed!==false)throw Error('INVALID_POLICY');
  const {error}=await client.from('binance_bot_research_policy').upsert({account_id:accountId,policy:normalized,approved:false,updated_at:new Date(now).toISOString()},{onConflict:'account_id'});
  if(error)throw Error('POLICY_WRITE_FAILED');
  return Object.freeze({status:'DRAFT_SAVED',approved:false,executionAllowed:false});
 };
}
