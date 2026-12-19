# Benchmarks (v0.3.0 experimental, testnet + local)

**Sample:** one testnet run (run 4, 2026-12-18, report `e2e-agent-testnet-2026-12-18T170754.json`). Figures
were read back from the RPC with `node scripts/check-evidence-testnet.mjs --json docs/v030/bench-tx.json`.
With **n = 1** per transaction type, these are observations, not averages. Fees include one-time storage rent
(the first write of an entry costs more), so they vary with state, not only with the type of transaction.
Passkey = software P-256 WebAuthn assertion (not Touch ID).

## On-chain (testnet)

| Transaction | Envelope | Fee charged (stroops) | Declared CPU instructions |
|---|---|---|---|
| Agent payment, agent key alone (first; creates spend records) | 2,280 B | 5,141,083 | 5.68 M |
| Agent payment, agent key alone (later) | 2,280 B | 658,395 | 5.73 M |
| Owner payment, passkey + ML-DSA (hybrid) | 5,748 B | 22,185 | 7.79 M |
| Emergency suspend, passkey alone | 1,888 B | 2,060,646 | see JSON |
| Emergency revoke, passkey alone | 2,028 B | 387,213 | see JSON |
| Resume, passkey + ML-DSA | 5,620 B | 19,723 | see JSON |
| Add agent rule (passkey + ML-DSA, installs the policy) | 8,612 B | 1.38 M – 4.01 M | 12.3 M |
| Upload agent-policy Wasm | 32,144 B | 127,661,248 | – |

The ML-DSA-44 signature makes the hybrid envelope ≈2.5× larger than an agent payment. Hybrid payments were cheaper
here because they write less new state (no policy spend history).

### agent-policy v5 → v6 (simulated CPU instructions, n = 1 per row, 2026-12-19)
| Transaction | v5 | v6 | Change |
|---|---|---|---|
| Agent pays 1 XLM (first) | 6,555,678 | 6,638,466 | +1.3% |
| Agent pays 3 XLM | 6,610,441 | 6,692,358 | +1.2% |
| Agent pays 0.2 XLM after resume | 6,799,702 | 6,881,618 | +1.2% |

Source: `cpuInsns` in the two 2026-12-19 E2E reports. The table above this one is from the older v4 run.

## Wasm
`agent_policy` v7: 33,442 B (sha256 `18965535…`, v6 without its event; CPU not measured again). v6: 34,111 B (sha256 `dd583e84…`); v4: 31,909 B (`6d118bc9…`). `fn_guard_policy`: 11,527 B (`137d2c53…`).

## Local (no network)
From `docs/v030/bench-local.json` (`node scripts/bench-local.mjs`, Node 22, Apple silicon, median of 5 batches):
- `simulateAgentPayment`: ≈2.2 µs per call.
- `scanAccount` with 8 rules: ≈1.6 µs per call (classification only; RPC reads dominate a real scan).

Not measured yet: confirmation latency distribution, and RPC-bound scan time (it depends on the provider).
