# v0.3.0-alpha.3 (experimental pre-release, main testnet demonstration)

**Testnet preview. Not audited. Not for real funds or mainnet.** The stable testnet fallback is v0.2.0 (release candidate); the released app on
`main` is still v0.1.2.

**Live demo:** https://hybrid-pq-signer-experimental.vercel.app/ (no login) · **Video, 1:49:** [watch in the browser](https://hybrid-pq-signer-experimental.vercel.app/watch.html).
Its playground payments are real testnet transactions signed with a software key instead of a passkey; waiting time is shortened.

## New since alpha.2
- **Fystack Cloud, run against the real sandbox.** An agent buys data over x402, the shop forwards the sale to a hosted Fystack MPC wallet, the API
  confirms the deposit and accepts a withdrawal request. [Flow, evidence and limits](../../integrations/fystack-cloud/README.md)
- **The withdrawal itself is not finished.** The request exists; a person has not approved it yet, so a completed withdrawal is **not verified**.
- **Merchant settlement step.** In our test the sandbox did not list a deposit made directly by a smart account. The shop therefore receives
  the money first and forwards it as a normal payment whose memo is the hash of the sale. **Direct smart-account deposits are not supported.**
- **Fystack status in the demo**, from the recorded run, with a button that re-reads its transactions from Stellar.
- **Watch page** for the demo video, with captions.

## Fystack Cloud status
| Part | Status on 2026-12-19 |
|---|---|
| Fystack Cloud API (sandbox) | Verified: signed requests, wallet address, deposit list, withdrawal request |
| Merchant settlement | Verified on testnet |
| Withdrawal request | Created |
| **Withdrawal completion** | **Pending. Not verified**: no approval and no transaction yet |

## Two separate Fystack integrations
| | Open-source engine `mpcium` | Fystack Cloud API |
|---|---|---|
| Protects | an AI agent's payment key | the shop's revenue |
| Runs | on our own computer, 2 of 3 nodes | hosted by Fystack, sandbox |
| Evidence | [7 of 7](../../integrations/fystack-mpc/evidence.json) | [recorded run](../../integrations/fystack-cloud/evidence.json) |

## Unchanged
Contracts are the same as in alpha.2: agent-policy v7 `CD775F3BRGMWAILJBRPFEDF4ZFXKJZOAHQ5EFZS7VFFO3KEQXYZTOPML`, agent-brake
`CC772AEVOPQUJYL7KWT5RFF24BRTMCLIR47DKRXMUERP6MUMDBHOCM4Y`.

## Known limits
- All limits in the [alpha.2 notes](RELEASE_NOTES_v0.3.0-alpha.2.md) still apply, except that the Fystack Cloud adapter has now been run.
- The Fystack withdrawal is pending; its completion has not been verified.
- The public demo does not call Fystack and holds no Fystack key.
- During settlement the shop's own key controls the money for a few seconds.
- The Fystack webhook code is tested offline only. USDC was not tested.
- Reviews were AI-assisted; none is a professional audit.
