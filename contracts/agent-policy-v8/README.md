# agent-policy v8 (experiment)

**Unaudited. Not used by the SDK defaults, the Playground or the demo. agent-policy v7 stays the default.**

Same rules, limits and error codes as [v7](../agent-policy), with a cheaper way to store recent payments. Deployed once to a separate testnet address
for fee measurements: [deployments/testnet-v8-experiment.json](../../deployments/testnet-v8-experiment.json).

- Fees, trade-offs, budget reset when moving from v7, and review findings: [BENCHMARKS.md](../../docs/v030/BENCHMARKS.md)
- Tests: `cargo test` here (v7's 65 tests, unchanged) and in [agent-policy-compare](../agent-policy-compare) (both versions side by side)
- Measure again: `E2E_TESTNET_WRITE=1 node scripts/bench-v8-testnet.mjs`
