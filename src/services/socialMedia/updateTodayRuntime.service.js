import {readUpdateTodayContentSnapshot} from './updateTodayContentSnapshot.service.js'
import {createUpdateTodaySnapshotStore} from './updateTodaySnapshotStore.service.js'
export function createUpdateTodayRuntimeLoader({db,loadPost,loadContent,adaptPost}){
 const store=createUpdateTodaySnapshotStore(db)
 return async input=>{
  const {job,items,platform}=input
  if(job?.post_kind!=='update'||!job.shared_source_queue_id||platform!=='facebook')return loadPost(input)
  if(!Array.isArray(items)||items.length!==1)return null
  let raw
  try{raw=await store.read(job)}catch{return loadPost(input)}
  if(raw==null)return loadPost(input)
  const identity={storyId:items[0].story_id,episodeId:items[0].episode_id,language:job.language}
  // Always rebuild through the canonical eligibility and preview checks.
  const current=await loadContent(input)
  if(!current)return null
  let snapshot
  try{snapshot=readUpdateTodayContentSnapshot(raw,identity)}catch{return adaptPost({platform,content:current})}
  const unchanged=['language','kind','format','caption','captionId','stories','photos'].every(k=>JSON.stringify(current[k])===JSON.stringify(snapshot[k]))
  return adaptPost({platform,content:unchanged?snapshot:current})
 }
}
