import test from 'node:test';
import assert from 'node:assert/strict';
import {batchFiles,inspectInventory} from './finalReleaseInventory.mjs';
import {statSync} from 'node:fs';
test('all final batch files present',()=>{const r=inspectInventory(name=>statSync(new URL(name,import.meta.url)).isFile());assert.deepEqual(r.missing,[]);assert.equal(r.expected,25);assert.equal(new Set(batchFiles).size,25);assert.equal(r.testsVerified,false);});
test('missing or failed lookup cannot pass',()=>{const r=inspectInventory(name=>{if(name===batchFiles[0])throw Error('private');return name!==batchFiles[1]});assert.deepEqual(r.missing,batchFiles.slice(0,2));assert.equal(r.executionAllowed,false);assert.equal(r.status,'FILES_MISSING');});
