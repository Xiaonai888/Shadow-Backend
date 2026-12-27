import test from 'node:test';import assert from 'node:assert/strict';import {trashQuery,validateTrash} from '../src/services/adminCharacterTrashPolicy.mjs';
const row={id:'x',author_id:'a',deleted_at:'2026-01-01T00:00:00Z',trash_expires_at:'2026-04-01T00:00:00Z',trash_author_hidden_at:'2026-01-02T00:00:00Z',image_count:1,image_bytes:10,payload:'private'};
const sample=()=>({ok:true,items:[row],summary:{trash_characters:1,author_removed:1,retained_images:1,retained_bytes:10},page:1,limit:20,total:1,has_more:false});
test('bounded query',()=>assert.deepEqual(trashQuery({page:'999999',limit:999,search:' x '}),{p_page:10000,p_limit:50,p_search:'x'}));
test('invalid query defaults',()=>assert.equal(trashQuery({limit:-1}).p_limit,20));
test('hidden author rows retained; private payload stripped',()=>{const r=validateTrash(sample());assert.equal(r.items[0].trash_author_hidden_at,row.trash_author_hidden_at);assert.equal(r.items[0].payload,undefined)});
test('invalid retention rejected',()=>assert.throws(()=>validateTrash({...sample(),items:[{...row,trash_expires_at:row.deleted_at}]})));
test('invalid response rejected',()=>assert.throws(()=>validateTrash({ok:true})));
