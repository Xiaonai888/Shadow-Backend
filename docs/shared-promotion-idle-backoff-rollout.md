# Shared Promotion Idle Backoff — Batch 6

Repository: `Xiaonai888/Shadow-Backend`, branch `main`.

## Safety and scope

This change is disabled by default. It does not change the Social Promotion poll interval, SQL RPC definitions, scheduled post deadlines, the shared dispatch/publish order, provider retry behavior, or any other worker's cadence. It adds no timers, tables, new RPCs, or new monitoring requests.

`SHARED_PROMOTION_IDLE_BACKOFF_ENABLED=true` opts in to skipping an *alternate* shared-promotion recovery pass after a fully empty dispatch/publisher cycle, **only when the existing Social Promotion poll also succeeded and reported no due work**. The original social poll still executes every scheduled tick. The maximum shared recovery interval in continuously idle conditions is approximately 4 minutes, instead of approximately 2 minutes. The old behavior is restored when the flag is false or unset.

The gate is cleared on wake, restart, nonempty polling, polling failure, shared-promotion failure, or a productive/uncertain shared cycle. A publisher link error is explicitly surfaced in its result and cannot be treated as an empty shared cycle; an already queued post can still be published after a link error.

**Important tradeoff:** A shared selection/job created by another instance, without a corresponding local wake, can be detected up to approximately 2 minutes later than before. An unusually short selection-expiry window could still lose eligibility before discovery. Therefore enable this only after verifying expiry, enqueue, multi-instance recovery, and posting-latency requirements in production-like testing. No claim of zero missed posts or guaranteed savings is made.

## Rollout

1. Apply the three complete Replace files and the test/documentation files from the ZIP; keep `SHARED_PROMOTION_IDLE_BACKOFF_ENABLED` absent or `false`.
2. Run `node --test src/tests/sharedPromotionIdleBackoff.test.mjs src/tests/sharedPromotionRuntimeEvidence.test.mjs test/sharedPromotionPublisher.test.mjs` along with project predeploy tests.
3. Confirm Social Promotion scheduled posts, Shared Promotion dispatch, link, claim, 15-minute stale publishing recovery, restart recovery, cross-instance recovery, and explicit wake behavior.
4. If and only if the extra idle detection latency is acceptable, set `SHARED_PROMOTION_IDLE_BACKOFF_ENABLED=true` in the Backend environment and redeploy. Compare the pre/post **actual provider RPC counts** with matching idle workloads (not just process-local observation counters).
5. If latency, recovery, or error rates regress, set the flag to `false` and redeploy. No SQL rollback is needed.

## Conditional request estimate (not verified production savings)

With one instance, no work and no wakes, the old 2-minute idle cadence makes about 720 shared cycles/day. Each fully idle cycle normally calls dispatch-stage, link-next and claim (3 RPCs). Opt-in alternating suppression could skip about 360 cycles/day, or up to 1,080 such RPCs/day. This is a theoretical scenario, not a measurement; enablement, errors, jobs, wakes, multiple instances and scheduling jitter change the result. The Social Promotion polling RPC is intentionally **not** reduced.
