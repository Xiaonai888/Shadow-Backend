# Limit reservation readback
Requires SQL 141–143 and existing limit draft/match modules. Explicit diagnostic only; no scheduler, writes or submission. The gate defaults disabled. A match still requires an audited atomic writer and execution integration. Run `node --test src/binance/demoRiskLimitReadback.test.mjs src/binance/demoRiskLimitReservationGate.test.mjs`.
