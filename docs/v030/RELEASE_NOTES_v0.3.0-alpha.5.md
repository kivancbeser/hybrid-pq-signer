# v0.3.0-alpha.5 (experimental pre-release)

**Stellar testnet only. Not audited. Not for real funds or mainnet.** The contracts used by the demo did not change since alpha.3. The stable version is still v0.1.2 on `main`.

**Live demo:** https://hybrid-pq-signer-experimental.vercel.app/ → **Start demo** (no login) ·
**Video, 1:58, recorded with alpha.5:** https://hybrid-pq-signer-experimental.vercel.app/watch.html · **[Judge guide](https://github.com/kivancbeser/hybrid-pq-signer/blob/v0.3.0-alpha.5/docs/JUDGE_GUIDE.md)** · **[Developer quick start](https://github.com/kivancbeser/hybrid-pq-signer/blob/v0.3.0-alpha.5/docs/v030/DEVELOPER_QUICKSTART.md)**

## New
- **A real AI model buys data.** Claude got a research task and four offers. It bought hourly prices itself, asked the owner for the daily ones, left two offers and wrote a report. It never held a key.
  This is one recorded run. **A script stood in for the owner; no person decided** ([record](https://github.com/kivancbeser/hybrid-pq-signer/blob/v0.3.0-alpha.5/docs/v030/agent-desk-model-run.json)).
- **Two agents, two jobs.** A research agent and an operations agent have different limits and payees and share one budget.
- **Manage agents.** Add, replace, remove and revoke them in the Playground. Replacing an agent does not reset the shared budget.
- **Decision center.** Every payment in plain words: who authorized it, why it was refused, whether money moved. Download it as text or JSON; no keys are included.
- **Real data.** Agents buy live Reflector prices and a network health report over x402.
- **USDC on testnet.** Agent payments, x402, the USD allowance and the web app were tested with Circle's testnet USDC and software keys
  ([results](https://github.com/kivancbeser/hybrid-pq-signer/blob/v0.3.0-alpha.5/docs/EVIDENCE.md)). The "experimental" label on USDC is gone; everything is still testnet only.

## Experiment: agent-policy v8
A cheaper way to store recent payments, on a separate testnet address. **v7 stays the default.** Measured on testnet, median fee in stroops:

| | v7 | v8 |
|---|---|---|
| Later agent payments (n = 33 each) | 726,206 | 22,037 |
| First payment of an account (n = 3 each) | 5,676,711 | 1,808,451 |
| Owner adds the first agent (n = 3 each) | 2,526,594 | 4,036,976 |

Moving an account from v7 to v8 starts a new budget. Read [the trade-offs](https://github.com/kivancbeser/hybrid-pq-signer/blob/v0.3.0-alpha.5/docs/v030/BENCHMARKS.md) first.

## Changed for developers
- New in the SDK: `replaceAgent`, `removeAgent`, `fundToken`, `planAgentRemove`, and an agent `purpose`.
- `SUPPORTED_ASSETS` and `V2_ASSETS` no longer set `experimental` on USDC.

## Still open
- **Fystack withdrawal: requested, approval pending, not completed.**
- **No independent security audit.** Reviews so far were AI-assisted.
- Touch ID was tested with v0.1.x, not with v0.3. Automated runs use software keys.
- Agent payments inside their limits are signed with a classical key and are not post-quantum protected.
- With v7 an agent payment still costs about 0.07 XLM, the first one 0.55 XLM.
- Gaian is not integrated. There are no users or customers yet.

## Contracts (testnet)
agent-policy v7 `CD775F3BRGMWAILJBRPFEDF4ZFXKJZOAHQ5EFZS7VFFO3KEQXYZTOPML` · agent-brake `CC772AEVOPQUJYL7KWT5RFF24BRTMCLIR47DKRXMUERP6MUMDBHOCM4Y`
Experiment only: agent-policy v8 `CDZ4AGRYPHIW2TQ766I5JRYM75CP7HXCSY57ZX2OEXMHCIYMQD6DFBBN`
