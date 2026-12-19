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
| Shorter lifetime for histories | Persistent entries have a minimum life set by the network: about 7 days on testnet, about 120 days on mainnet (read 2026-12-19). Below 30 days this helps on testnet only | Does not solve the cost on mainnet |
| Fixed number of time slots | 24 hourly totals instead of one record per payment: no growth and no limit of 16 | Slightly stricter or looser window edge; new accounting to review |
| Temporary storage | Half the rent rate and a much shorter minimum life | Expired data is gone for good. Tried as agent-policy v8, below |

### Experiment: agent-policy v8 (separate testnet contract, unaudited, not the default)
`contracts/agent-policy-v8` keeps v7's rules, limits and error codes. It stores one 45-byte record per payment in temporary storage instead of three
persistent ones. The time of the last spend stays in persistent storage: if the records are missing while that time is less than 24 hours old, every agent
payment is refused (#5229), so a lost record never means "nothing spent". The owner pays the long-lived entries' rent at install.

**Measured on testnet, 2026-12-19.** Six fresh accounts, three per version, running at the same time with the same steps: 12 payments by one agent, one by a second
agent, two refusals, a stop, a resume, one more payment and one replaced agent. Every fee is read back from the ledger. Raw data: [bench-v8-testnet.json](bench-v8-testnet.json).
Contract: [`CDZ4AGRY…`](https://stellar.expert/explorer/testnet/contract/CDZ4AGRYPHIW2TQ766I5JRYM75CP7HXCSY57ZX2OEXMHCIYMQD6DFBBN).

| Fee charged, stroops (median) | n per version | v7 | v8 | Change |
|---|---|---|---|---|
| **Later payments, a few seconds apart** | 33 | 726,206 | **22,037** | −97% |
| First payment of the account | 3 | 5,676,711 | 1,808,451 | −68% |
| A second agent's first payment | 3 | 5,252,055 | 1,369,272 | −74% |
| Owner adds the first agent | 3 | 2,526,594 | 4,036,976 | **+60%** |
| Owner adds a second agent | 3 | 1,826,181 | 3,431,969 | **+88%** |
| Owner replaces an agent, adding the new rule | 3 | 1,518,714 | 3,124,005 | **+106%** |
| Emergency stop | 3 | 852,187 | 852,187 | 0 |
| Owner resumes the agents | 3 | 399,681 | 399,684 | 0 |

Adding one agent and making its first payment costs 0.82 XLM with v7 and 0.58 XLM with v8, so v8 is already cheaper after one payment in this setup.
The 30 behaviour checks of this run (15 per version) passed: shared and own budgets, two refusals, stop, and no budget reset after replacing an agent.
v7 cost about 3% more here than in the earlier run above (726,206 against 707,002); testnet's rent price moves.
A v8 payment is below the 50,000 stroops that the public x402.org facilitator accepts. Settling one there has **not** been tried.
**Not measured on testnet:** payments a day apart, and anything on mainnet. The local table below covers those cases as estimates only.

#### What to know before using v8
| Topic | What happens |
|---|---|
| **Budget reset when moving** | v8 is another contract with its own shared budget. An account that has v7 and v8 agents can spend both budgets in one day. Remove the v7 agents first and wait 24 hours, or start v8 with a smaller budget. No contract enforces this |
| No automatic migration | Every agent is removed and added again with both owner keys. Spending history does not move |
| Records can expire early | They live 48 hours after a write and at least 36 hours at 5 seconds per ledger. If ledgers closed faster than one in 3.34 seconds, agent payments would stop (#5229) until 24 hours after the last one. The owner can still pay, remove and stop |
| The owner pays more at the start | See the table. Short-lived agents that pay once or twice gain little |
| Mainnet | Persistent entries live much longer there. In the local estimate an agent that pays once a day pays slightly more with v8 |
| Removing during a payment | If an agent pays while its removal is being signed, the removal can fail once and must be prepared again |
| Recognised by our tools | The SDK can read v8 when given its address. The scanner does not know v8 and reports it for review |

#### Status of the review findings
A read-only AI review (not an audit) found no way to overspend and four medium findings. We broke each fixed part on purpose to see that a test fails.

| Finding | Fix | Checked by |
|---|---|---|
| Stop, revoke and resume entries could live only a week on testnet | Extended to 30 days at each owner action, as in v7 | Test fails when the extension is shortened |
| Views failed while records were missing | They answer, report the budget as used up and set `history_available: false` | Two tests fail when missing records count as zero |
| The comparison with v7 was too narrow | Four agents, two tokens, every budget error must occur, lost records, full histories | 7,935 random payments, same answers |
| (low) The records' lifetime had a thin margin | 48 hours after a write, at least 36 hours | Test fails when the minimum is cut to 24 hours |
| The cost table hid the dearer cases | Install, replacement and next-day costs are shown | Tables here |

The fixes themselves have not been reviewed by a second person.

**Local measurements, not testnet transactions** ([bench-v8-local.json](bench-v8-local.json), `contracts/agent-policy-compare`). Same steps, same test host, testnet fee rates.
Transaction size and inclusion fee are left out for both.

| Fee in stroops (median) | n | v7, local | v8, local | v7, real testnet |
|---|---|---|---|---|
| **Testnet entry lifetimes** | | | | |
| Later payments, a few seconds apart | 33 | 708,462 | **19,001** | 707,002 |
| A payment every 7 hours (highest rent of one payment) | 24 | 510,562 (686,836) | 18,302 (208,611) | not measured |
| First payment of the account | 3 | 5,523,725 | 1,759,487 | 5,523,061 |
| First payment of the next day | 3 | 373,162 | 193,679 | not measured |
| Owner installs the policy for one agent | 3 | 1,575,302 | **3,129,732** | not measured |
| **Mainnet entry lifetimes, testnet fee rates** | | | | |
| Later payments, a few seconds apart | 33 | 2,776,658 | 22,299 | – |
| A payment every 7 hours (highest rent of one payment) | 24 | 19,320 (2,755,032) | 21,600 (16,435) | – |
| First payment of the next day | 3 | 19,052 | **26,573** | – |
| Owner installs the policy for one agent | 3 | 16,741,993 | 10,632,194 | – |

Read it honestly: v8 makes payments that follow each other much cheaper. On testnet the owner pays about twice as much to install, because v8 pays 30 days of rent
there. An agent that pays once a day saves little, and with mainnet lifetimes it pays slightly more. The runs are deterministic, so n counts payments, not independent samples.
The rent rate was derived from v7's later payments on testnet. The local model said 19,001 for a later v8 payment; testnet charged 22,037, which includes the size and inclusion fee that the model leaves out.

Same decisions: all 65 v7 tests pass unchanged on v8. In 60 random sequences with four agents and two tokens (7,935 payments: 5,468 accepted, 2,467 refused for eight different
reasons, 518 owner changes) both versions gave the same answers and budgets. Differences: while records are missing, #5229 comes before the budget errors and the views
report the budgets as used up (`history_available: false`).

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
