// Isolated staging only. Durable SQL is the source of truth.
// A successful claim is HELD for reconciliation, never permission to submit.
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ORDER_ID = /^shd_[0-9a-f]{32}$/;

export function createDemoDispatchClaim({client,enabled=()=>false}={}) {
  if (typeof client?.rpc !== 'function' || typeof enabled !== 'function') {
    throw Error('INVALID_DEPENDENCY');
  }
  // An in-process guard protects against accidental repeated calls; PostgreSQL's
  // permanent PK is the actual guard across processes and server restarts.
  const attempted = new Set();
  return async ({accountId,id}={}) => {
    try {
      if (enabled() !== true) return 'DISABLED';
      if (typeof accountId !== 'string' || !UUID.test(accountId) ||
          typeof id !== 'string' || !ORDER_ID.test(id)) return 'INVALID_SCOPE';
      const account = accountId.toLowerCase();
      const key = `${account}:${id}`;
      // Never call the writer twice for the same order in this process,
      // even after a network timeout. Inspect the database instead.
      if (attempted.has(key)) return 'RECONCILIATION_REQUIRED';
      attempted.add(key);
      if (enabled() !== true) return 'RECONCILIATION_REQUIRED';
      const reply = await client.rpc('binance_bot_claim_demo_dispatch', {
        p_account: account,
        p_id: id,
      });
      if (enabled() !== true || reply?.error || reply?.data !== true) {
        return 'RECONCILIATION_REQUIRED';
      }
      return 'CLAIMED_HELD';
    } catch {
      // Neither timeout nor an exception proves that a database write failed.
      return 'RECONCILIATION_REQUIRED';
    }
  };
}
