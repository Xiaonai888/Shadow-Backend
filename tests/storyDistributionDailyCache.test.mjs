import test from 'node:test';
import assert from 'node:assert/strict';
import {createDailyReportCache} from '../src/services/storyDistributionDailyCache.service.js';
test('single flight, limit and expiry',async()=>{
 let calls=0,t=0;
 const read=createDailyReportCache(async()=>{calls++;return Array.from({length:20},(_,i)=>i)},{now:()=>t});
 const [a,b]=await Promise.all([read('2026-12-23'),read('2026-12-23')]);
 assert.equal(a.length,10);assert.deepEqual(a,b);assert.equal(calls,1);
 await read('2026-12-23');assert.equal(calls,1);
 t=900001;await read('2026-12-23');assert.equal(calls,2);
});
test('failed load respects cooldown and retries after expiry', async () => {
  let calls = 0;
  let t = 0;

  const read = createDailyReportCache(
    async () => {
      if (++calls === 1) throw Error('failed');
      return [];
    },
    { now: () => t }
  );

  await assert.rejects(
    read('2026-12-23'),
    /failed/
  );

  await assert.rejects(
    read('2026-12-23'),
    /REPORT_COOLDOWN/
  );

  assert.equal(calls, 1);

  t = 59999;

  await assert.rejects(
    read('2026-12-23'),
    /REPORT_COOLDOWN/
  );

  assert.equal(calls, 1);

  t = 60000;

  assert.deepEqual(
    await read('2026-12-23'),
    []
  );

  assert.equal(calls, 2);

  await read('2026-12-23');

  assert.equal(calls, 2);
});
