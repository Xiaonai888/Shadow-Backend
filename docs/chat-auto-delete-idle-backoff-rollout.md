# Chat Auto Delete bounded idle backoff — Batch 7

Scope: `expire_due_chat_messages` only; 90-day evidence cleanup remains unchanged.

- Flag: `CHAT_AUTO_DELETE_IDLE_BACKOFF_ENABLED=true` opt-in. Default unset/false preserves the legacy 2-minute healthy cadence.
- Successful RPC must return an integer `expired_messages: 0`. After 3 consecutive confirmed zero results, recovery checks occur every 4 minutes maximum. A positive count or invalid response resets to 2 minutes.
- A failed RPC preserves the existing bounded 4- then 5-minute retry; a successful result resets error backoff.
- 10-second initial check on process restart, then baseline checks until consecutive zero results. No new timers, SQL, DB tables, heartbeat, or external calls.
- Safety: Multi-instance changes and new chat messages are NOT locally observable. When enabled, a newly expired message may be detected about 4 minutes after expiration (plus RPC execution time). Do not activate if product policy requires the original <=2-minute check.
- Rollback: remove/set `CHAT_AUTO_DELETE_IDLE_BACKOFF_ENABLED=false` and restart/redeploy. No schema migration required.
- No production request savings are claimed without a before/after measurement. In an entirely idle single instance over 24h: fixed 2m ~720 RPC calls/day; after warm-up 4m ~360 calls/day; theoretical ~360 fewer/day, excluding restarts/errors/work.
- Testing: Run `node --test src/tests/chatAutoDeleteIdlePolicy.test.mjs` and the relevant repository regression suite. Confirm expiry behavior using test messages and DB outcomes before enabling in production.
