// Compare previews against the same published version; never publish here.
export function reviewKnowledgeQueue(previews,{keyOf,sameAnswer,maxRows=250}={}) {
  if(!Array.isArray(previews)||!previews.length||previews.length>5||typeof keyOf!=='function'||typeof sameAnswer!=='function'||!Number.isInteger(maxRows)||maxRows<1||maxRows>250)throw new TypeError('Invalid review queue')
  const version=previews[0]?.version,rows=[],groups=new Map()
  if(!Number.isSafeInteger(version)||version<1)throw new TypeError('Invalid version')
  for(const [source,p] of previews.entries()){
    if(p?.version!==version||!Array.isArray(p.rows)||p.rows.length>50||rows.length+p.rows.length>maxRows)throw new TypeError('Invalid or stale preview')
    for(const row of p.rows){
      if(!row?.entry||typeof row.action!=='string')throw new TypeError('Invalid preview row')
      const item={...row,source,review_required:true};rows.push(item)
      const key=keyOf(row.entry);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(item)
    }
  }
  for(const group of groups.values()){
    if(group.some(r=>!sameAnswer(group[0].entry,r.entry))){for(const r of group)r.action='import_conflict'}
    else {let seen=false;for(const r of group){if(r.action==='new'){if(seen)r.action='import_duplicate';seen=true}}}
  }
  const counts=Object.create(null)
  for(const row of rows)counts[row.action]=(counts[row.action]??0)+1
  return {version,rows,counts,proposed:rows.filter(r=>r.action==='new').map(r=>r.entry),published:false,review_required:true}
}
