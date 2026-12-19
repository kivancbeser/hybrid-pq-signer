# v0.3.0-alpha.4 (experimental pre-release)

**Stellar testnet only. Not audited. Not for real funds or mainnet.** No contract changed since alpha.3. The stable version is still v0.1.2 on `main`.

**Live demo:** https://hybrid-pq-signer-experimental.vercel.app/ → **Start demo** (no login, about one minute) ·
**Video, 1:49, recorded with alpha.3:** https://hybrid-pq-signer-experimental.vercel.app/watch.html · **[Judge guide](https://github.com/kivancbeser/hybrid-pq-signer/blob/v0.3.0-alpha.4/docs/JUDGE_GUIDE.md)** · **[Developer quick start](https://github.com/kivancbeser/hybrid-pq-signer/blob/v0.3.0-alpha.4/docs/v030/DEVELOPER_QUICKSTART.md)**

## New
- **Start demo:** one guided story, about a minute: an agent buys data, is refused twice, and the owner approves one payment.
- **Recorded run:** the same story from a real earlier run, clearly labelled, for when testnet is down.
- **Payments left:** the app, the SDK (`agentCapacity`) and the MCP server show how many payments can still be recorded, read from the contract.
- **Research agent example** with separate planner, checker, signer and approver. Run with a fixed script; it can also use a real Claude client (no recorded run yet).
- **Guides:** [judges](https://github.com/kivancbeser/hybrid-pq-signer/blob/v0.3.0-alpha.4/docs/JUDGE_GUIDE.md) · [developers](https://github.com/kivancbeser/hybrid-pq-signer/blob/v0.3.0-alpha.4/docs/v030/DEVELOPER_QUICKSTART.md) · [who signs what](https://github.com/kivancbeser/hybrid-pq-signer/blob/v0.3.0-alpha.4/docs/v030/AUTHORIZATION_MATRIX.md) · [Fystack](https://github.com/kivancbeser/hybrid-pq-signer/blob/v0.3.0-alpha.4/integrations/FYSTACK.md) · [security review package](https://github.com/kivancbeser/hybrid-pq-signer/blob/v0.3.0-alpha.4/docs/v030/SECURITY_REVIEW_PACKAGE.md)

## Fixed
- The simulator counted an agent's earlier payments as zero and could count expired ones. It now reads the contract's counters and uses the same 24-hour rule.
- Fystack amounts were compared as floating-point numbers. They are now exact integers.
- A Fystack event that arrived before its sale was recorded was lost. It is now kept and matched.
- Payout retries used a new random key each time. The key now comes from the business reference. `requestPayout` needs `reference`; `id` is gone.
- `live.mjs` refuses to open a second withdrawal while one is waiting.

## Measured
An agent payment costs about 0.07 XLM, the first one 0.55 XLM. 97% or more of that is storage rent, not computation ([measurements](https://github.com/kivancbeser/hybrid-pq-signer/blob/v0.3.0-alpha.4/docs/v030/BENCHMARKS.md)).

## Verified in real time
The 24-hour window of the v0.2 allowance: a day after the first payment, the old amount no longer counted, a new payment was accepted
([transaction](https://stellar.expert/explorer/testnet/tx/9163e7ee4b0257da128550755745d81f256b8d3f679b5dfa3357d80eecff070f)) and the limit still applied. The clock was not changed.

## Checks know what they tested
`verify.mjs` records the exact commit, whether the tree had changes, dependency versions, and a category for each check. `--clean` tests the commit itself.
One file, `version.json`, states the version. The page shows the source commit it was built from.

## Still open
- **Fystack withdrawal: requested, approval pending, not completed.** The webhook and restart rules are tested offline only.
- **USDC payments are not verified.** All tests use test XLM.
- **No independent security audit.** Reviews so far were AI-assisted.
- No recorded run with a real AI model as planner; Touch ID is not tested with v0.3.
- Agent payments inside their limits are signed with a classical key and are not post-quantum protected.
- Gaian is not integrated.

## Contracts (unchanged, testnet)
agent-policy v7 `CD775F3BRGMWAILJBRPFEDF4ZFXKJZOAHQ5EFZS7VFFO3KEQXYZTOPML` · agent-brake `CC772AEVOPQUJYL7KWT5RFF24BRTMCLIR47DKRXMUERP6MUMDBHOCM4Y`
