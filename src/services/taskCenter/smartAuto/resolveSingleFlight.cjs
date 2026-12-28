function createResolveSingleFlight(limit = 256) {
  const pending = new Map();
  return async function run(key, work) {
    let task = pending.get(key);
    if (!task) {
      if (pending.size >= limit) return work();
      task = Promise.resolve().then(work);
      pending.set(key, task);
      const clear = () => { if (pending.get(key) === task) pending.delete(key); };
      task.then(clear, clear);
    }
    return structuredClone(await task);
  };
}
module.exports = { createResolveSingleFlight };
