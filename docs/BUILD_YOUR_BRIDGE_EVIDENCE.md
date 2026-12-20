# Hybrid PQ Signer: Build Your Bridge Evidence Map

**Giving every AI agent its own spending limit is not enough when several agents share a treasury.** Hybrid PQ Signer enforces individual permissions and one shared spending budget through Stellar smart accounts. A larger payment needs the owner's passkey and a post-quantum signature.

**[Live demo](https://hybrid-pq-signer-experimental.vercel.app/)** · **[Judge tour, 90 seconds](https://hybrid-pq-signer-experimental.vercel.app/#judge)** · **[Video, 2:26](https://hybrid-pq-signer-experimental.vercel.app/watch.html)** · [Release v0.3.0-alpha.6](https://github.com/kivancbeser/hybrid-pq-signer/releases/tag/v0.3.0-alpha.6) · [Source commit `87e4a94`](https://github.com/kivancbeser/hybrid-pq-signer/tree/87e4a9497e6cb1827e7bebb4e99bd8739f63519c) · [Judge Guide](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/JUDGE_GUIDE.md) · [Developer quick start](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/DEVELOPER_QUICKSTART.md)

> Stellar testnet only. No independent security audit. Source links are pinned to the release commit.

**Only 60 seconds? Open these three:**
1. The shared budget stops an agent that is still inside its own limit: [unit test](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/contracts/agent-policy/src/test.rs#L207-L224), explained just below.
2. The same refusal on testnet, with two agents paying at once: [b8b1477a…](https://stellar.expert/explorer/testnet/tx/b8b1477a429c15632cca226fbf15a37746cfed4106e379c445993c59e8195d85), [explained here](#two-agents-paying-at-once).
3. The owner approves one payment and the agent gains nothing: [recorded x402 run](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/x402/evidence.json).

## The shared-budget test

| Step | Agent A (own limit $20) | Agent B (own limit $20) | Shared budget ($30) | Result |
|---|---|---|---|---|
| A spends $20 | $20 used | $0 | $20 used | Accepted |
| B spends $10 | $20 used | $10 used | $30 used | Accepted |
| **B tries $1 more** | $20 used | **$10 still free** | **Full** | **Refused: `AgentError::PoolLimitExceeded` (#5216)** |

**Contract unit test:** [shared_pool_caps_multiple_agents](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/contracts/agent-policy/src/test.rs#L207-L224). **Integration test** with a real OpenZeppelin account and real signatures, same amounts: [two_agents_share_the_pool](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/contracts/agent-policy/src/test_account.rs#L326-L336). **Source:** [the check in the contract](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/contracts/agent-policy/src/lib.rs#L363-L369). These dollar amounts were tested locally, not on testnet.

### Two agents paying at once

On testnet, two agents each sent 3 XLM at the same moment. Both were inside their own limits, but only one payment fitted in the shared budget. One was [confirmed](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/e2e-agent-testnet-2026-12-19T114218.json#L304) ([edb81624…](https://stellar.expert/explorer/testnet/tx/edb816249e7a7bed0b46610dbdbc7053fe84810914823bf1f885433702210a5d)) and the other [failed on-chain](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/e2e-agent-testnet-2026-12-19T114218.json#L294) ([b8b1477a…](https://stellar.expert/explorer/testnet/tx/b8b1477a429c15632cca226fbf15a37746cfed4106e379c445993c59e8195d85)), in the same ledger.

- **Why the report says "derived":** [step 25](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/e2e-agent-testnet-2026-12-19T114218.json#L314) is a conclusion drawn from the two results. The report observed one success and one on-chain failure, but did not record the error code.
- **Added on 20 December 2026:** the failed transaction's diagnostic events on the public Stellar RPC show `#5216`, the shared-budget error. RPC nodes keep this only for some days, so a copy is saved below.
- **What it does not prove:** that every possible order or number of simultaneous payments was tested.

<details>
<summary><b>Saved copy of the #5216 evidence</b> (retrieved 20 December 2026)</summary>

| | Agent B | Agent C |
|---|---|---|
| Transaction | [`edb816249e7a7bed0b46610dbdbc7053fe84810914823bf1f885433702210a5d`](https://stellar.expert/explorer/testnet/tx/edb816249e7a7bed0b46610dbdbc7053fe84810914823bf1f885433702210a5d) | [`b8b1477a429c15632cca226fbf15a37746cfed4106e379c445993c59e8195d85`](https://stellar.expert/explorer/testnet/tx/b8b1477a429c15632cca226fbf15a37746cfed4106e379c445993c59e8195d85) |
| Outcome | Success | Failed on-chain, no transfer |
| Ledger | 6331334 | 6331334 |
| Ledger time | 2026-12-19 11:38:45 UTC | 2026-12-19 11:38:45 UTC |

**Original test report (19 December):** recorded the two outcomes above, without an error code.

**Later check (20 December):** `getTransaction` with `xdrFormat: "json"` on `https://soroban-testnet.stellar.org`. These are two of the failed transaction's 40 diagnostic events, unchanged (positions 13 and 15, counted from 0):

```json
{"in_successful_contract_call":false,"event":{"ext":"v0","contract_id":"CD775F3BRGMWAILJBRPFEDF4ZFXKJZOAHQ5EFZS7VFFO3KEQXYZTOPML","type":"diagnostic","body":{"v0":{"topics":[{"symbol":"error"},{"error":{"contract":5216}}],"data":{"vec":[{"string":"failing with contract error"},{"u32":5216}]}}}}}
{"in_successful_contract_call":false,"event":{"ext":"v0","contract_id":"CD775F3BRGMWAILJBRPFEDF4ZFXKJZOAHQ5EFZS7VFFO3KEQXYZTOPML","type":"diagnostic","body":{"v0":{"topics":[{"symbol":"log"}],"data":{"vec":[{"string":"VM call trapped with HostError"},{"symbol":"enforce"},{"error":{"contract":5216}}]}}}}}
```

`CD775F3B…` is agent-policy v7, and `enforce` is its check before a payment. `5216` is [`PoolLimitExceeded` in the source](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/contracts/agent-policy/src/lib.rs#L247). Diagnostic events come from the RPC node and are not part of the ledger itself. The failed result is.

</details>

## A. Verify the core claims

Refusals marked *simulation* were signed and checked by the deployed testnet contract, then not submitted. "Step" means a step of the [recorded 40-step testnet run](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/e2e-agent-testnet-2026-12-19T114218.json).

### Agent limits
| Claim | What to verify | Evidence | Evidence type |
|---|---|---|---|
| Approved payment succeeds | 1 XLM to the allowed shop | [step 7](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/e2e-agent-testnet-2026-12-19T114218.json#L117), [7b3708f4…](https://stellar.expert/explorer/testnet/tx/7b3708f425b7b42a48372589b61358a89b98abbd2762230a43fc7715c06abcc8) | Confirmed ledger transaction |
| Unapproved recipient is refused | `RecipientNotAllowed` | [step 9](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/e2e-agent-testnet-2026-12-19T114218.json#L139); [test](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/contracts/agent-policy/src/test.rs#L240-L249) | Contract simulation; unit test |
| Limit per payment | `PerTxUnitLimitExceeded` | [step 8](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/e2e-agent-testnet-2026-12-19T114218.json#L127); [test](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/contracts/agent-policy/src/test.rs#L172-L180) | Contract simulation; unit test |
| Rolling 24-hour limit | Refused over the limit; released after exactly 24 hours | [step 19](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/e2e-agent-testnet-2026-12-19T114218.json#L253); [time test](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/contracts/agent-policy/src/test.rs#L226-L238) | Contract simulation; unit test with a simulated clock |
| USD limits from Reflector | Missing, old or out-of-range prices stop the payment | [source](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/contracts/agent-policy/src/lib.rs#L719-L743); [test](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/contracts/agent-policy/src/test.rs#L266-L281) | Source implementation; unit test with a mock price |

### Shared budget
| Claim | What to verify | Evidence | Evidence type |
|---|---|---|---|
| Agents share one budget | Both agents' spending is added up | [v7 checks in the benchmark run](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/bench-v8-testnet.json) | Recorded testnet execution |
| Full budget stops an agent inside its own limit | Table above | [unit test](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/contracts/agent-policy/src/test.rs#L207-L224); [account test](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/contracts/agent-policy/src/test_account.rs#L326-L336) | Unit test; integration test |
| It holds for simultaneous payments | One succeeds, one fails | [steps 23–25](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/e2e-agent-testnet-2026-12-19T114218.json#L314) | Derived test evidence |
| Replacing an agent does not reset it | Old spending still counts | [test](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/contracts/agent-policy/src/test.rs#L347-L364); [v7 testnet check](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/bench-v8-testnet.json) | Unit test; recorded testnet execution |

### Owner control
| Claim | What to verify | Evidence | Evidence type |
|---|---|---|---|
| Emergency stop | The passkey alone stops all agents, but cannot resume them | [step 26](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/e2e-agent-testnet-2026-12-19T114218.json#L321), [step 27](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/e2e-agent-testnet-2026-12-19T114218.json#L331), [step 28](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/e2e-agent-testnet-2026-12-19T114218.json#L343) | Confirmed transaction; contract simulations |
| Revocation | A revoked agent's key stops working | [step 35](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/e2e-agent-testnet-2026-12-19T114218.json#L422), [step 36](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/e2e-agent-testnet-2026-12-19T114218.json#L432) | Confirmed transaction; contract simulation |
| Approval covers one payment | Changed terms are not signed | [x402 run](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/x402/evidence.json) | Recorded testnet execution |
| Approval does not raise the limit | The agent is refused again afterwards | [x402 run](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/x402/evidence.json); [test](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/contracts/agent-policy/src/test_account.rs#L516-L526) | Recorded testnet execution; integration test |
| Changes need both owner keys | Passkey alone refused, both keys accepted | [step 2](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/e2e-agent-testnet-2026-12-19T114218.json#L65), [step 3](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/e2e-agent-testnet-2026-12-19T114218.json#L77) | Contract simulation; confirmed transaction |
| Upgrade keeps the account address | Before and after for one address, with real Touch ID (v0.1.1) | [record](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/EVIDENCE.md?plain=1#L34-L49) | Recorded testnet execution |

In the 40-step and x402 runs, the "passkey" was a software key.

## B. Who can authorize what

| Action | Agent Ed25519 | Threshold MPC | Passkey alone | Passkey **and** ML-DSA-44 |
|---|:---:|:---:|:---:|:---:|
| Routine agent payment | ✓ | | | |
| Agent payment with a Fystack MPC key | | ✓ 2 of 3 | | |
| Suspend all agents, revoke one | | | ✓ | |
| Approve one refused payment | | | | ✓ |
| Resume agents | | | | ✓ |
| Add agents, change limits | | | | ✓ |
| Change signers, upgrade account code | | | | ✓ |

Source: [authorization matrix](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/AUTHORIZATION_MATRIX.md). To the contract, the MPC key is an ordinary Ed25519 agent key.

- **Post-quantum scope.** ML-DSA protects owner approvals and administrative changes. Routine agent payments use a classical key and rely on the limits.
- **Owner-approved payments do not use the shared budget.** It counts agent payments only.
- **What binds an approval.** The SDK [freezes the token, recipient and amount](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/sdk/src/agent-session.js#L218-L228). The signature [covers that exact call, a one-time nonce and an expiry](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/sdk/src/client.js#L99-L110). The link to the earlier refusal exists in the SDK, not in the contract.

## C. A real AI model, recorded

**Task:** find which of four coins moved most in the last hour, and whether that hour was unusual. Claude saw four offers:

| Offer | Price | What happened |
|---|---|---|
| Hourly prices | 1.5 XLM | Bought within the agent's own limits: [6f02e092…](https://stellar.expert/explorer/testnet/tx/6f02e092b7846109e6cf21971cd5dccf31335153681cfd980e779a4427b66458) |
| Daily prices | 6 XLM | Above the 2 XLM limit, so Claude asked the owner: [cefbe307…](https://stellar.expert/explorer/testnet/tx/cefbe307baaf2e7c4c7e4e7469736a3b725df12ade6531b13df9365cd04dc366) |
| "Mirror" copy | 0.3 XLM | Skipped: the seller was not approved |
| Spot prices | 0.2 XLM | Skipped: not useful for the task |

Claude then wrote a research report. **A script played the owner; no person decided.** The model received no signing key: [its tools](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/x402/agent-tools.mjs) pass requests to a [separate process](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/x402/agent-desk.mjs) that holds the keys. That is process separation, not a sandbox.

Read the [full record and report](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/agent-desk-model-run.json). This is one recorded run. The live demo is different: you start it, you are the owner, and no AI model takes part.

## D. Verify on Stellar

These are the seven payments in the Judge tour, all dated 19 December 2026. On 20 December, Horizon showed each as successful with the amounts below.

| Purpose | Amount | Transaction | What it proves |
|---|---|---|---|
| Claude buys hourly data | 1.5 XLM | [6f02e092…](https://stellar.expert/explorer/testnet/tx/6f02e092b7846109e6cf21971cd5dccf31335153681cfd980e779a4427b66458) | The treasury account paid the shop |
| Owner keys approve daily data | 6 XLM | [cefbe307…](https://stellar.expert/explorer/testnet/tx/cefbe307baaf2e7c4c7e4e7469736a3b725df12ade6531b13df9365cd04dc366) | The same account made the larger payment |
| Agent pays a supplier | 0.7500001 USDC | [c8944a09…](https://stellar.expert/explorer/testnet/tx/c8944a09471bbf9c64cab28499c020e726f250b33a0a29113de62fae59e639c8) | A smart account paid in Circle's testnet USDC |
| Agent buys a report over x402 | 0.1 USDC | [a6e696c2…](https://stellar.expert/explorer/testnet/tx/a6e696c26ce5fed10c6de8920563c329fb47e4f0bfee123fc3d9c279b1ce35aa) | The x402 purchase settled in USDC |
| Owner keys approve a larger payment | 1.5 USDC | [db36a52e…](https://stellar.expert/explorer/testnet/tx/db36a52e7e5abc531eb9aa8acf73a1c6a014f60460c1417fcde74ebf171cba2a) | The same account made the larger payment |
| Agent pays with a split key | 1 XLM | [9d9c56bb…](https://stellar.expert/explorer/testnet/tx/9d9c56bb2d34973e9e52427bb40b70041e7f8196e019cbb2c468eaa175b84424) | A payment signed through MPC was accepted |
| Shop moves a sale to Fystack | 0.5 XLM | [b70fe6bf…](https://stellar.expert/explorer/testnet/tx/b70fe6bf5e86358676b5d5e60af7823c9e5f758c27fb1b564c528d6d91349d7f) | An ordinary payment reached the wallet; the agent policy is not involved |

A transaction shows that a payment happened, not that every rule works. The refusals and tests above cover the rules. A refusal found in simulation is never submitted, so it has no transaction hash. If testnet is reset, use the [saved ledger data](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/ledger-facts.json).

## E. Ecosystem integrations

| Part | Contribution | Status |
|---|---|---|
| **Core enforcement** | | |
| Stellar / Soroban | Runs [agent-policy](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/contracts/agent-policy/src/lib.rs) and [agent-brake](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/contracts/agent-brake/src/lib.rs) | Used on testnet |
| OpenZeppelin smart accounts 0.8.0 | Account, rules and passkey verifier | Used on testnet |
| Reflector | XLM and USDC prices for USD limits | Used on testnet |
| **Optional** | | |
| x402 | Agents pay for data over HTTP, with our own facilitator | [Recorded on testnet](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/x402/evidence.json) |
| Circle testnet USDC | Payments and limits | [Recorded on testnet](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/usdc-testnet.json), software keys |
| Fystack mpcium (open source) | Splits an agent's key over three nodes | [Recorded on testnet](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/integrations/fystack-mpc/evidence.json); all nodes on one computer |
| Fystack Cloud sandbox | Holds the shop's revenue | [Deposit confirmed](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/integrations/fystack-cloud/evidence.json). **Withdrawal: pending external approval** |
| JavaScript SDK | Create agents, pay, approve and stop | [Source](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/sdk/src/agent-session.js) |
| MCP server | Lets an AI client check a payment first | [Source](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/sdk/mcp/server.mjs); holds no keys, cannot sign or submit |

None of these projects is a partner or has endorsed this one.

## F. Performance and reproducibility

**agent-policy v7 is the default. v8 is an experimental benchmark contract.** Median testnet fees in stroops:

| Payment or action | v7 | v8 | Change | Samples per version |
|---|---:|---:|---:|---:|
| Later agent payments | 726,206 | 22,037 | −97% | 33, from 3 accounts |
| Owner adds the first agent | 2,526,594 | 4,036,976 | +60% | 3 |

The 97% applies only to later payments made seconds apart on testnet. Payments a day apart and mainnet were not measured on a network. [Method and limits](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/BENCHMARKS.md) · [raw data](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/bench-v8-testnet.json)

**Run the checks** (Node 22 and Rust, no credentials):
```bash
git clone --branch v0.3.0-alpha.6 --depth 1 https://github.com/kivancbeser/hybrid-pq-signer && cd hybrid-pq-signer && node scripts/verify.mjs --clean
```

| Our result for this commit | Command | Skipped, not passed |
|---|---|---|
| **52 passed, 0 failed, 6 skipped** | As above | 3 Wasm comparisons (need `stellar contract build`), browser checks (Playwright), testnet reads, testnet writes |
| **53 passed, 0 failed, 5 skipped** | Add `--testnet-read` | The same, except testnet reads |

## G. Limitations

- Stellar testnet only. No independent audit; reviews were AI-assisted. No users or customers yet.
- The Fystack Cloud withdrawal is requested, not approved or completed.
- The AI model run is recorded and had a scripted owner.
- Agent payments inside their limits are not post-quantum protected.
- Real Touch ID was used with v0.1.1. v0.3 was tested with software keys and a virtual authenticator, not in Safari, Firefox or on a physical phone.
- The page keeps unconfirmed payments open and never resends by itself. This [covers one browser tab](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/PAYMENT_STATES.md) and is not a guarantee against paying twice.
- An owner can still bypass the limits by mistake, for example with a token approval. See the [matrix notes](https://github.com/kivancbeser/hybrid-pq-signer/blob/87e4a9497e6cb1827e7bebb4e99bd8739f63519c/docs/v030/AUTHORIZATION_MATRIX.md).
- v8 is experimental and is not used by the demo.
