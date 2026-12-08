const TABLES=['runs','findings','schedule']
const FUNCTIONS=['store','claim','finish','metadata']
const COMMON=['present','anon_access','authenticated_access','writer_access']
function validated(rows,names,extra) {
  if(!Array.isArray(rows)||rows.length!==names.length) return null
  const map=new Map()
  for(const r of rows){
    if(!r||!names.includes(r.name)||map.has(r.name)||![...COMMON,extra].every(k=>typeof r[k]==='boolean')) return null
    map.set(r.name,r)
  }
  return map
}
export function inspectSecurityReportMetadata(data) {
  const tables=validated(data?.tables,TABLES,'rls'),functions=validated(data?.functions,FUNCTIONS,'security_definer')
  if(!tables||!functions) return {status:'partial',issues:[]}
  const issues=[]
  function add(kind,name,code,severity,title,description){
    issues.push({key:`metadata:${kind}:${name}:${code}`,source:'database_security',severity,title,description,recommendedAction:'Review the report-storage migration and effective database permissions. Apply only reviewed changes.'})
  }
  for(const [kind,rows] of [['table',tables],['function',functions]]){
    for(const [name,r] of rows){
      if(!r.present){add(kind,name,'missing','warning',`Report ${kind} ${name} missing`,'An expected report-storage object is unavailable.');continue}
      if(r.anon_access||r.authenticated_access) add(kind,name,'exposure','critical',`Unexpected report ${kind} access (${name})`,'Effective privileges allow a non-service application role to access this private object.')
      if(kind==='table'&&!r.rls) add(kind,name,'rls','critical',`Report table RLS disabled (${name})`,'The private report table does not have row-level security enabled.')
      if(kind==='function'&&r.security_definer) add(kind,name,'definer','critical',`Unexpected privileged report function (${name})`,'The report function is no longer configured as SECURITY INVOKER.')
      if(!r.writer_access) add(kind,name,'writer','warning',`Report service access missing (${name})`,'The service role lacks expected report-storage privileges.')
    }
  }
  return {status:issues.some(i=>i.severity==='critical')?'critical':issues.length?'warning':'passed',issues}
}
