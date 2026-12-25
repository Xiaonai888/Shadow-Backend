# Protection functional fixture tests
Run `node --test src/binance/demoProtectionFixedFunctional.test.mjs src/binance/demoProtectionTrailingFunctional.test.mjs`.
These exercise the existing server wiring with mocked database and Testnet HTTP responses. No network, real orders, credentials or database writes. The trailing RPC is simulated, not an authoritative reservation. The route still needs mounting in the existing admin router. A passing run does not verify live Testnet or SQL execution. Keep feature flags disabled until separately reviewed.
