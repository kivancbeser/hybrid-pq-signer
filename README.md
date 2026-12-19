# Hybrid PQ Signer

**Give AI agents a budget without giving them control of your treasury.**

Programmable authorization for Stellar wallets, treasuries and AI agents.

[![ci](https://github.com/kivancbeser/hybrid-pq-signer/actions/workflows/ci.yml/badge.svg)](https://github.com/kivancbeser/hybrid-pq-signer/actions/workflows/ci.yml)
[![network](https://img.shields.io/badge/network-Stellar%20testnet%20only-orange)](docs/EVIDENCE.md)
[![status](https://img.shields.io/badge/status-unaudited-red)](SECURITY.md)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**[Start the live demo](https://hybrid-pq-signer-experimental.vercel.app/)** (no login, no wallet) · **[Judge tour, 90 seconds](https://hybrid-pq-signer-experimental.vercel.app/#judge)** · **[Video, 2:26](https://hybrid-pq-signer-experimental.vercel.app/watch.html)** · **[Judge guide](docs/JUDGE_GUIDE.md)** · **[Developer quick start](docs/v030/DEVELOPER_QUICKSTART.md)**

[![The overview page with the payment preview](docs/img/v030-overview.jpg)](https://hybrid-pq-signer-experimental.vercel.app/)

> **Experimental, testnet only, not audited. Never use real funds.** Latest published preview: [v0.3.0-alpha.6](https://github.com/kivancbeser/hybrid-pq-signer/releases/tag/v0.3.0-alpha.6) ([notes](docs/v030/RELEASE_NOTES_v0.3.0-alpha.6.md)). Stable version: [`main`](https://github.com/kivancbeser/hybrid-pq-signer/tree/main), v0.1.2.

## The problem
An AI agent that can pay usually holds a key that can pay anyone, any amount. Limits inside the agent's own app are gone when the app is wrong, the model is fooled, or the key is stolen.

## What it does
Every agent gets its own key and its own rule on an OpenZeppelin smart account. Soroban contracts on Stellar check each payment.

- **Limits per agent:** amount, rolling 24-hour budget in USD, approved recipients, expiry.
- **One shared budget:** several agents together cannot spend more than the treasury allows.
- **Owner approval for one payment:** above the limit, a passkey plus a post-quantum ML-DSA signature approve exactly that payment. The agent's permission does not grow.
- **Emergency stop:** one owner key suspends all agents. Starting them again needs both keys.
- **Clear records:** every answer says who authorized it, why it was refused and whether money moved. A payment without proof on the ledger is never shown as paid ([payment states](docs/v030/PAYMENT_STATES.md)).
- **Existing accounts:** a compatible account can be upgraded in place. It keeps its address, and no balance migration is required ([how](docs/ACCOUNT_SECURITY.md)).

It is not a new wallet. It is for teams that let agents pay for data and services, Stellar wallet developers and small treasuries. There are no users or customers yet.

## Try it
| You want to | Open |
|---|---|
| See it without reading much | [Judge tour](https://hybrid-pq-signer-experimental.vercel.app/#judge), eight short steps from recorded payments |
| Act as the owner | [Live demo](https://hybrid-pq-signer-experimental.vercel.app/) → **Start live demo**. It makes a throwaway testnet treasury |
| Check transactions yourself | [Evidence with explorer links](docs/EVIDENCE.md), or "Verified on Stellar" on the first page |
| Build with it | [Quick start](docs/v030/DEVELOPER_QUICKSTART.md), or the [Developers page](https://hybrid-pq-signer-experimental.vercel.app/#developers) |

```js
const agent = await session.addAgent('buyer', { symbols: ['XLM'], maxPerTxUnits: 2, maxPerTxUsd: '1',
  dailyLimitUsd: '2', poolLimitUsd: '5', recipients: [shop], lifetimeSeconds: 3600 });
const r = await session.agentPay(agent.ruleId, { to: shop, amount: '0.5' });   // 'confirmed' | 'refused' | 'failed-on-chain'
```

## How it works
```mermaid
flowchart LR
  AG["AI agent<br/>own limited key"] --> POL["agent-policy<br/>budget · recipients · expiry"]
  OW["Owner<br/>passkey + ML-DSA"] --> ADM["Admin rule<br/>large payments, all changes"]
  OW -- "passkey alone" --> BR["agent-brake<br/>stop only"]
  POL & ADM & BR --> ACC[("OpenZeppelin smart account")]
  RF["Reflector price"] -.-> POL
  ACC -- "x402 purchase" --> SH["Shop"]
```
The client simulates each call and refuses to sign anything but the requested payment. The final answer always comes from the contract. More: [architecture](docs/v030/AGENT_MODULE.md), [who signs what](docs/v030/AUTHORIZATION_MATRIX.md), [threat model and limits](SECURITY.md).

## What has been tested, and how
| Part | State | Evidence |
|---|---|---|
| Agent limits, shared budget, emergency stop, owner approval | Testnet | [40 of 40 scenarios](docs/v030/e2e-agent-testnet-2026-12-19T114218.json) |
| Agents buy data over x402 | Testnet. Agent payments need our own facilitator for now | [x402/](x402/README.md) |
| A real AI model (Claude) chose and bought data | One recorded testnet run. **A script stood in for the owner.** The model never held a key | [run](docs/v030/agent-desk-model-run.json) |
| Payments in Circle's testnet USDC, also over x402 | Testnet, software keys | [EVIDENCE 7.5](docs/EVIDENCE.md) |
| Account upgrade with real Touch ID | Testnet, with v0.1.1 on 18 December 2026. Later runs use software keys | [EVIDENCE 1.1](docs/EVIDENCE.md) |
| Agent key split over three nodes ([Fystack's open-source engine](integrations/fystack-mpc/README.md)) | Testnet, local development cluster | [evidence](integrations/fystack-mpc/evidence.json) |
| Shop revenue in a [Fystack Cloud](integrations/fystack-cloud/README.md) wallet | Sandbox deposit confirmed. **Withdrawal requested, not completed** | [evidence](integrations/fystack-cloud/evidence.json) |
| Read-only [MCP server](docs/v030/MCP.md) | Local | [script](docs/v030/research-agent-script.json) |

We are not partners of these projects and they have not endorsed us.

### Fees, and the v8 experiment
With the default contract, **v7**, an agent payment costs about 0.07 XLM in network fees, mostly storage rent. **v8** is a separate testnet contract for benchmarks only:
the median fee of a later payment fell from 0.0726 to 0.0022 XLM (97% lower, 33 payments per version). Adding the first agent costs 60% more with v8. The public demo and SDK defaults use v7. [Measurements](docs/v030/BENCHMARKS.md).

## Known limits
- Not audited. AI-assisted reviews are not a professional audit.
- Payments inside an agent's limits are signed with a classical key and are **not** post-quantum protected.
- The price oracle is trusted. A missing, old or out-of-range price stops the payment.
- 16 payments per agent and 64 per account in 24 hours. Not suited to micropayments.
- Designed for compatible OpenZeppelin `stellar-accounts` 0.8 smart accounts and tested with v0.8.0. Classic `G…` accounts cannot use it.
- The demo keeps its keys in the browser. A product needs real key custody ([design](docs/v030/KEY_MANAGEMENT.md)).

## Check the code
```bash
node scripts/verify.mjs
```
Needs Node 22 and Rust, no credentials. Skipped and pending checks are listed and never counted as passed. Local preview: `node scripts/build-site.mjs`, then `node scripts/serve-local.mjs 5190` and open http://localhost:5190/.

| Folder | Content |
|---|---|
| `contracts/` | Soroban policies and verifiers |
| `sdk/` | JavaScript SDK with types, MCP server, examples |
| `x402/` | Shop, client and research agent |
| `integrations/` | Fystack Cloud and mpcium |
| `web/` | The demo. No build framework |
| `docs/` | [Account security reference](docs/ACCOUNT_SECURITY.md), [integration guide](docs/INTEGRATION.md), [evidence](docs/EVIDENCE.md), [prior art](docs/PRIOR_ART.md), [roadmap](docs/ROADMAP.md) |

## Credits

Builds on **Manatee Wallet** (ML-DSA verifier, MIT, reused unchanged), **OpenZeppelin stellar-contracts** (account, WebAuthn verifier, policy framework), **Reflector**, and Stellar's quantum-readiness docs. Related work: Nido / Perch, LATTICE, AegisQ, brunomlr/mldsa-smart-account-demo, OZ's spending-limit policy — compared in [docs/PRIOR_ART.md](docs/PRIOR_ART.md).

## AI assistance

Built with substantial help from an AI coding assistant (Anthropic's Claude), which wrote much of the code, tests and documentation under the author's direction. The author chose the design, reviewed the results and ran the demos; every reported result comes from an actual run. The security review was AI-assisted and is not an independent audit.

## Licence

MIT — see [LICENSE](LICENSE). Third-party code and licences: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
