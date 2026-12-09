// Pure, dependency-injected cleanup runner. Only durable claims are eligible.
const UUID='[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
const uuid=new RegExp(`^${UUID}$`)
export function checkedCleanupKey(row){
  if(!row||!uuid.test(row.target_id||'')||!uuid.test(row.lease_id||''))throw new Error('INVALID_CLEANUP_CLAIM')
  const prefix=row.kind==='temp'?'payout-receipt-direct-temp/':row.kind==='orphan'?'payouts/':null
  if(!prefix)throw new Error('INVALID_CLEANUP_KIND')
  const path=new RegExp(`^${prefix}${row.target_id}/${row.kind==='orphan'?'r2-':''}${UUID}\\.(png|jpg|webp)$`)
  if(typeof row.object_key!=='string'||!path.test(row.object_key))throw new Error('INVALID_CLEANUP_KEY')
  return row.object_key
}
export function createAdminMediaCleanup({claim,remove,finish,report=()=>{}}){
  let busy=false
  const log=code=>{try{report(code)}catch{}}
  return Object.freeze({async tick(){
    if(busy)return false;busy=true
    try{
      const row=await claim();if(!row)return false
      let ok=false
      try{await remove(checkedCleanupKey(row));ok=true}catch{log('ADMIN_MEDIA_CLEANUP_RETRY')}
      try{if(await finish(row,ok)!==true)log('ADMIN_MEDIA_CLEANUP_LEASE_LOST')}catch{log('ADMIN_MEDIA_CLEANUP_FINISH_UNCERTAIN')}
      return true
    }catch{log('ADMIN_MEDIA_CLEANUP_CLAIM_FAILED');return false}finally{busy=false}
  }})
}
