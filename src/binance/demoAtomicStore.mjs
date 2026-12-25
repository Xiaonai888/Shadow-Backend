import { orderIntent } from './orderIntent.mjs';
import { createDemoRiskProtectedReservation } from './demoRiskProtectedReservation.mjs';
import { createProtectiveExitReservation } from './decisionEngine/runtime/protectiveExitReservation.mjs';
import { parseDecimal } from './decisionEngine/core/decimal.mjs';

const PRICE_PATTERN =
  /^(?:0|[1-9]\d{0,15})(?:\.\d{1,16})?$/;

export function createDemoAtomicStore(
  client,
  { quoteFor, clock = Date.now } = {}
) {
  return Object.freeze({
    async reserve(input) {
      try {
        const intent = orderIntent(input);
        const protection = input?.protection;

        if (
          typeof client?.schema !== 'function' ||
          !protection ||
          typeof protection !== 'object' ||
          Array.isArray(protection)
        ) {
          return false;
        }

        // BUY: mandatory atomic portfolio risk check.
        if (
          intent.side === 'BUY' &&
          protection.kind === 'ENTRY_DRAFT'
        ) {
          const plan = protection.plan;

          if (
            plan?.ok !== true ||
            plan.researchOnly !== true ||
            plan.executionAllowed !== false ||
            plan.symbol !== intent.symbol ||
            ![
              plan.quantity,
              plan.entryPrice,
              plan.stopPrice,
              plan.takeProfitPrice
            ].every(
              value =>
                typeof value === 'string' &&
                PRICE_PATTERN.test(value)
            )
          ) {
            return false;
          }

          const quantity = parseDecimal(plan.quantity);
          const entry = parseDecimal(plan.entryPrice);
          const stop = parseDecimal(plan.stopPrice);
          const target = parseDecimal(plan.takeProfitPrice);

          if (
            quantity <= 0n ||
            quantity !== parseDecimal(intent.quantity) ||
            stop <= 0n ||
            entry <= stop ||
            target <= entry
          ) {
            return false;
          }

          const reserveRiskProtected =
            createDemoRiskProtectedReservation({
              client,
              enabled: () => true
            });

          return await reserveRiskProtected(intent, {
            entryPrice: plan.entryPrice,
            stopPrice: plan.stopPrice,
            targetPrice: plan.takeProfitPrice
          }) === true;
        }

        // SELL: preserve existing protective exit.
        if (
          intent.side === 'SELL' &&
          protection.kind === 'EXIT_TRIGGER'
        ) {
          const result =
            await createProtectiveExitReservation(
              client,
              { quoteFor, clock }
            ).reserve({
              accountId: intent.accountId,
              entryReservationId:
                protection.entryReservationId,
              symbol: intent.symbol,
              decisionId: intent.decisionId,
              quantity: intent.quantity,
              trigger: protection.trigger,
              observedBid: protection.observedBid,
              quoteEventMs: protection.quoteEventMs,
              nowMs: protection.nowMs,
              preview: protection.preview,
              controls: protection.controls
            });

          return (
            result.status ===
              'EXIT_RESERVED_NOT_SUBMITTED' &&
            result.reservationId === intent.id
          );
        }

        return false;
      } catch {
        return false;
      }
    }
  });
}
