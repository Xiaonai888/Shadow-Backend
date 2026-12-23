export function createActiveAccount({store}) {
 const valid=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
 return Object.freeze({async select(id){if(!valid(id))throw Error('INVALID_ID');return {id:await store.selectActive(id)};},async current(){const id=await store.activeId();if(!id)return {id:null};const rows=await store.list();return {id:rows.some(r=>r.id===id&&r.connected)?id:null};}});
}
