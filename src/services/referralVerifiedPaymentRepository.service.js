import { ReferralError } from './referralPolicy.service.js'
// t.query is the existing trusted PostgreSQL transaction client, never public RPC.
// The same client must be used by the cross-program payment claim adapter.
export function createVerifiedPaymentRepository(t) {
  if(typeof t?.query!=='function') throw new ReferralError('REFERRAL_NOT_READY',503)
  const rows=async(sql,params=[])=>{
    const result=await t.query(sql,params)
    if(!Array.isArray(result?.rows)) throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503)
    return result.rows
  }
  const one=async(sql,params=[],optional=false)=>{
    const r=await rows(sql,params)
    if(r.length===0&&optional)return null
    if(r.length!==1)throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503)
    return r[0]
  }
  const lockWallet=async(user,policy=false)=>{
    if(policy) await one('SELECT id FROM public.shadow_referral_policy_v1 WHERE id=1 FOR SHARE')
    if(!await one('SELECT user_id FROM public.shadow_referral_wallets_v1 WHERE user_id=$1::uuid FOR UPDATE',[user],true)) throw new ReferralError('REFERRAL_WALLET_NOT_FOUND',409)
  }
  const fields='id,user_id,diamonds::text,usd_per_diamond::text,amount_usd::text,status,requested_at,resolved_at,payment_profile_snapshot,payment_reference'
  return Object.freeze({
    async lockForRequest(user,key){await lockWallet(user,true);return one(`SELECT ${fields} FROM public.shadow_referral_withdrawal_requests_v1 WHERE user_id=$1::uuid AND request_key=$2`,[user,key],true)},
    async lockedRequest(user,id){await lockWallet(user);return one(`SELECT ${fields} FROM public.shadow_referral_withdrawal_requests_v1 WHERE user_id=$1::uuid AND id=$2::uuid FOR UPDATE`,[user,id],true)},
    detail:id=>one(`SELECT ${fields} FROM public.shadow_referral_withdrawal_requests_v1 WHERE id=$1::uuid AND amount_usd>=10`,[id],true),
    profile:user=>one('SELECT * FROM public.shadow_referral_reader_payment_profile_v1($1::uuid)',[user],true),
    async enabled(){await rows('SELECT public.shadow_referral_require_enabled_v1()')},
    saveProfile:({user,bank,account,key,verifier})=>one('SELECT id,bank_name,account_name,verified_at FROM public.shadow_referral_save_verified_reader_profile_v1($1::uuid,$2::text,$3::text,$4::text,$5::uuid)',[user,bank,account,key,verifier]),
    request:({user,key,diamonds,rate})=>one('SELECT id,user_id,diamonds::text,amount_usd::text,status,requested_at,resolved_at FROM public.shadow_referral_request_verified_withdrawal_v1($1::uuid,$2::text,$3::numeric,$4::numeric)',[user,key,diamonds,rate]),
    resolve:({user,id,target,actor,note})=>one('SELECT id,user_id,diamonds::text,amount_usd::text,status,requested_at,resolved_at FROM public.shadow_referral_resolve_withdrawal_v1($1::uuid,$2::uuid,$3::text,$4::uuid,NULL::text,$5::text)',[user,id,target,actor,note]),
    confirm:({user,id,actor,proofId,reference,amountUsd,note})=>one('SELECT id,user_id,diamonds::text,amount_usd::text,status,requested_at,resolved_at FROM public.shadow_referral_confirm_verified_payment_v1($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::numeric,$7::text)',[user,id,actor,proofId,reference,amountUsd,note]),
    history:(user,page)=>rows('SELECT id,diamonds::text,amount_usd::text,status,requested_at,resolved_at FROM public.shadow_referral_withdrawals_page_v1($1::uuid,$2::integer)',[user,page]),
    adminList:(page,status)=>rows('SELECT id,user_id,diamonds::text,amount_usd::text,status,requested_at FROM public.shadow_referral_admin_withdrawals_page_v1($1::integer,$2::text)',[page,status]),
  })
}
