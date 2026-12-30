import {createUpdateTodaySnapshotLoader} from './updateTodaySnapshotLoader.service.js'
import {createUpdateTodaySnapshotStore} from './updateTodaySnapshotStore.service.js'
// Recheck the current canonical public payload before reusing stored copy.
export function createUpdateTodayRuntimeLoader({db,loadPost,loadContent,adaptPost}){
 const store=createUpdateTodaySnapshotStore(db)
 return async input=>{
  const loader=createUpdateTodaySnapshotLoader({loadPost,readSnapshot:job=>store.read(job),adaptPost,validateCurrent:async ({content})=>{
   const current=await loadContent(input)
   return !!current&&['language','kind','format','caption','captionId','stories','photos'].every(k=>JSON.stringify(current[k])===JSON.stringify(content[k]))
  }})
  return loader(input)
 }
}
