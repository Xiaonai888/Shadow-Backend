import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectionFinalHost as make} from './demoProtectionFinalHost.mjs';
test('explicit start, single mount, single close',()=>{let mounts=0,closes=0;const h=make({options:{router:{}},wire:()=>{mounts++;return {close(){closes++}}}});assert.equal(mounts,0);h.start();assert.throws(()=>h.start());h.close();h.close();assert.equal(mounts,1);assert.equal(closes,1)});
test('failed mount cannot retry',()=>{const h=make({options:{router:{}},wire:()=>{throw Error('failed')}});assert.throws(()=>h.start());assert.equal(h.status(),'FAILED');assert.throws(()=>h.start())});
test('close before start prevents mount',()=>{const h=make({options:{router:{}},wire:()=>assert.fail()});h.close();assert.throws(()=>h.start())});
