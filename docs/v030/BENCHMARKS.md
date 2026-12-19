# Benchmarks (v0.3.0 experimental, testnet + local)

## Cost of a payment, measured 2026-12-19 (agent-policy v7)
Method: `E2E_TESTNET_WRITE=1 node scripts/bench-fees.mjs 3 12`. Three fresh accounts in parallel, 69 real testnet payments of 0.1 XLM, no errors. Each
number is read back from the ledger; the fee split comes from the transaction's own metadata. Raw data: [bench-fees.json](bench-fees.json).
Testnet fees and state prices can differ from mainnet. First factor: a software P-256 key.

| Payment | n | Fee, median (stroops) | Fee, p95 | In XLM | of which storage rent | Transaction size |
|---|---|---|---|---|---|---|
| Plain account | 15 | 6,942 | – | 0.0007 | 0 | 668 B |
| Owner, both keys (P-256 + ML-DSA) | 15 | 22,218 | – | 0.0022 | 1,415 | 5,756 B |
| **Agent, later payments** | 33 | **707,002** | 707,608 | **0.071** | 688,210 (97%) | 2,740 B |
| **Agent, first payment of the account** | 3 | **5,523,061** | – | **0.55** | 5,505,004 (99.7%) | 2,740 B |
| Second agent, its first payment | 3 | 5,109,946 | – | 0.51 | 5,091,396 (99.6%) | 2,740 B |

| Time | Prepare and sign, median | Submit to confirmed, median | p95 |
|---|---|---|---|
| Agent, later payments (n = 33) | 1.2 s | 3.9 s | 3.0 s / 5.7 s |
| Owner, both keys (n = 15) | 1.4 s | 3.1 s | – |

### What causes the cost
**Storage rent, not computation.** Everything else in an agent payment (instructions, reads, transaction size, the price lookup, the policy checks, the
signature) costs about 18,000 stroops, less than the owner's payment with ML-DSA.
- Each payment writes an entry to three histories (agent in USD, agent per token, shared budget). Together they grow by 240 bytes.
- The contract keeps these entries alive for 30 days, so every added byte pays about 30 days of rent.
- The first payment pays to keep the new entries alive for those 30 days.
- The fee does not grow with the number of payments in the window: payment 2 and payment 12 cost the same. Instructions grow slightly (6.65 M to 7.34 M).

### What this means
- A 0.5 XLM purchase costs the fee payer 0.07 XLM, or 0.55 XLM for an agent's first one. **This is not economical for micropayments.** It fits a few larger
  purchases a day, where limits matter more than fees. In our x402 setup the facilitator pays the fee, not the agent.
- The public x402.org facilitator accepts at most 50,000 stroops, so it refuses agent payments. Owner payments (22,218) fit. Our facilitator runs the same
  official library with a ceiling of 10,000,000; the highest fee the simulation asked for was 6,353,585.

### Options, not implemented
| Option | Idea | Trade-off |
|---|---|---|
| Shorter lifetime for histories | Spend records matter for 24 hours. Keeping them 2 to 3 days instead of 30 should cut most of the rent | Expired persistent entries need a restore; must never read as "nothing spent" |
| Fixed number of time slots | 24 hourly totals instead of one record per payment: no growth and no limit of 16 | Slightly stricter or looser window edge; new accounting to review |
| Temporary storage | Cheaper entries | Data disappears when it expires. Dangerous for budgets unless proven safe |

Each changes the accounting that the limits depend on, so each needs its own design, tests and review before a new deployment. Nothing was changed now.

---

# Earlier measurements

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
here because they write less new state (no policy spend history); the newer measurement above confirms it.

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

Not measured yet: RPC-bound scan time (it depends on the provider).
