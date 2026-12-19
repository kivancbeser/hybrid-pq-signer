# v0.3.0-alpha.2 (experimental pre-release, main testnet demonstration)

**Testnet preview. Not audited. Not for real funds or mainnet.** The stable testnet fallback is v0.2.0 (release candidate,
branch `dev/v0.1.2-hardening`); the released app on `main` is still v0.1.2.

**Live demo:** https://hybrid-pq-signer-experimental.vercel.app/ (no login) · **Video, 93 s:** [watch in the browser](https://hybrid-pq-signer-experimental.vercel.app/watch.html). Its payments are
real testnet transactions signed with a software key instead of a passkey; waiting time is shortened.

## New since alpha.1
- **Agent Playground** in the web app: a disposable treasury with two AI-agent keys on live testnet. Six guided scenarios,
  four security challenges, a shared-budget panel, an approval inbox and a decision log with explorer links. No login, no wallet.
- **x402**: agents buy data over HTTP 402 within their on-chain limits; purchases above them go to the owner. [Details](../../x402/README.md)
- **Threshold agent keys**: an agent key held by Fystack's open-source MPC engine, 2 of 3 nodes. [Details](../../integrations/fystack-mpc/README.md)
- **Fystack Cloud sandbox adapter**: written and mock-tested, **not yet run against the sandbox**. [Details](../../integrations/fystack-cloud/README.md)
- **agent-policy v7**: the same checks as v6 without its own payment event, which x402 facilitators refuse. [Trade-off](AGENT_MODULE.md)
- **MCP**: new read-only tool `evaluate_x402_payment`.
- **Fix**: in browsers, the check of an agent key's binding always failed (a Node-only `Buffer`). Affected alpha.1 web code only; contracts were not affected.

## Contracts (testnet)
| Contract | Address | Wasm SHA-256 |
|---|---|---|
| agent-policy v7 | `CD775F3BRGMWAILJBRPFEDF4ZFXKJZOAHQ5EFZS7VFFO3KEQXYZTOPML` | `18965535de154c3c7e854c08bc80df892bef0412a88ae4f986d7a29d4048132a` |
| agent-brake (unchanged) | `CC772AEVOPQUJYL7KWT5RFF24BRTMCLIR47DKRXMUERP6MUMDBHOCM4Y` | `deployments/testnet-v030-exp.json` |

## Evidence (2026-12-19, our own runs; not independently verified)
| Run | Result |
|---|---|
| Agent module end to end, v7 | 40 of 40 as expected, [report](e2e-agent-testnet-2026-12-19T114218.json) |
| x402 end to end | 10 of 10, [report](../../x402/evidence.json) |
| MPC agent key | 7 of 7, [report](../../integrations/fystack-mpc/evidence.json) |
| Playground on the public demo | scenarios A, B and D, an agent x402 purchase and an owner-approved one; all scenarios and the shared-budget, expiry and invoice challenges on a local build |

## Known limits
- Automated runs and the playground's quick start use a **software key in place of a passkey**. Choosing "Use my passkey" uses a real one.
- Agent payments within limits are not post-quantum protected.
- Agent x402 payments need a facilitator with a higher fee ceiling than the public one.
- v7 writes no policy event, so a spend history must be read from the token's `transfer` events.
- Prices come from Reflector and are trusted within a band. At most 4 agents per account, 16 payments per agent in 24 h.
- USDC: no funded USDC payment has been verified.
- Reviews were AI-assisted; none is a professional audit.
- Everything listed in the [alpha.1 notes](RELEASE_NOTES_v0.3.0-alpha.1.md) still applies.
