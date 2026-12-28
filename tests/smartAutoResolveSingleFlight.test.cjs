const test = require('node:test');
const assert = require('node:assert/strict');
const { createResolveSingleFlight } = require('../src/services/taskCenter/smartAuto/resolveSingleFlight.cjs');
test('concurrent same key shares work, results isolated, later call fresh', async () => {
  const run = createResolveSingleFlight(); let calls = 0;
  const work = async () => ({ count: ++calls });
  const results = await Promise.all(Array.from({length: 10}, () => run('a', work)));
  assert.equal(calls, 1); results[0].count = 99; assert.equal(results[1].count, 1);
  await run('a', work); assert.equal(calls, 2);
});
test('different keys isolated and failures retry', async () => {
  const run = createResolveSingleFlight(); let calls = 0;
  await Promise.all(['a','b'].map(k => run(k, async () => ++calls))); assert.equal(calls, 2);
  await assert.rejects(run('a', async () => { throw Error('offline'); }), /offline/);
  assert.equal(await run('a', async () => 7), 7);
});
