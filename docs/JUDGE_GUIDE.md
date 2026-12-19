# Judge guide

**Hybrid PQ Signer gives AI agents a budget without giving them control of the treasury.** Contracts on Stellar check every payment.

Testnet only. Not audited. Latest published release: [v0.3.0-alpha.6](https://github.com/kivancbeser/hybrid-pq-signer/releases/tag/v0.3.0-alpha.6).
The line at the top of the demo shows the exact version and source commit it was built from.

| | |
|---|---|
| **Fastest: Judge tour** | https://hybrid-pq-signer-experimental.vercel.app/#judge, eight steps in about 90 seconds. Recorded payments, nothing is sent |
| **Live demo** | https://hybrid-pq-signer-experimental.vercel.app/ → **Start live demo** |
| **Video, 2:26** | https://hybrid-pq-signer-experimental.vercel.app/watch.html |
| **Code** | branch `exp/v0.3.0`. `main` is the older stable version, v0.1.2 |

![One step of the Judge tour](img/v030-judge-tour.jpg)

## The live demo, about one minute
Press **Start live demo**. It needs no login, wallet or funds. You are the owner.

| Step | You see | Why it matters |
|---|---|---|
| 1 | A treasury and an agent with a small budget are created on testnet | Nothing is prepared in advance |
| 2 | The agent buys data over x402 | Normal work needs no person |
| 3 | An unknown shop asks for the same amount and is **refused** | The contract refuses, not the web page |
| 4 | A 6 XLM purchase is above the agent's limit and is **refused** | The agent cannot raise its own limit |
| 5 | You approve that one payment with both owner keys | A person decides, and the agent gains nothing |
| 6 | The shop's revenue in Fystack | **Recorded** sandbox run |

If testnet is down, use the Judge tour or **Explore a recorded run**. Both send nothing. The panel "Would this payment go through?" on the first page is a simulation in your browser.

## What else to open on that page
| Look at | What it shows | Live or recorded |
|---|---|---|
| **A real AI model buys market data** | Claude got a task and four offers, bought one itself, asked the owner for a bigger one, left two, and wrote a report | Recorded. **A script stood in for the owner; no person decided** |
| **Create treasury** | Two agents with different limits and payees and one shared budget. You can add, replace and revoke them | Live, you are the owner |
| **Decision center** | Every payment in plain words: who authorized it, why it was refused, whether money moved. If the ledger has not confirmed a payment, it says so and offers **Check the outcome**. Download as text or JSON | Live |
| **The same limits in USDC** | Payments and refusals with Circle's testnet USDC | Recorded |

## Architecture
```mermaid
flowchart LR
  AG["AI agent<br/>own limited key"] --> POL["agent-policy<br/>budget · recipients · expiry"]
  OW["Owner<br/>passkey + ML-DSA"] --> ADM["Admin rule<br/>large payments, all changes"]
  OW -- "passkey alone" --> BR["agent-brake<br/>stop only"]
  POL & ADM & BR --> ACC[("OpenZeppelin smart account")]
  RF["Reflector price"] -.-> POL
  ACC -- "x402 purchase" --> SH["Shop account"]
  SH -- "normal payment" --> FY["Fystack Cloud sandbox"]
```

## Integrations and their real status
| Sponsor or standard | What we use it for | Status | Code | Evidence |
|---|---|---|---|---|
| **Reflector** | XLM price (SEP-40) for USD limits. A missing, old (over 15 min) or out-of-range price stops the payment | TESTNET-VERIFIED | [agent-policy](../contracts/agent-policy/src/lib.rs) | [40-step run](v030/e2e-agent-testnet-2026-12-19T114218.json) |
| **OpenZeppelin** | Smart account 0.8.0 and its WebAuthn verifier, unchanged | TESTNET-VERIFIED | [sdk/src/account.js](../sdk/src/account.js) | [EVIDENCE.md](EVIDENCE.md) |
| **x402** | Agents pay over HTTP 402 with the official library | TESTNET-VERIFIED. Agent payments need our own facilitator, because the public one has a lower fee ceiling | [x402/](../x402/README.md) | [evidence](../x402/evidence.json) |
| **Fystack mpcium** (open source) | An agent key split over three nodes, two must sign | TESTNET-VERIFIED on a local development cluster | [fystack-mpc/](../integrations/fystack-mpc/README.md) | [evidence](../integrations/fystack-mpc/evidence.json) |
| **Fystack Cloud** (hosted API) | The shop's treasury: deposit confirmed, withdrawal requested | API and settlement verified in the sandbox. **Withdrawal completion pending** | [fystack-cloud/](../integrations/fystack-cloud/README.md) | [evidence](../integrations/fystack-cloud/evidence.json) |
| **Circle USDC** (testnet) | Agent payments, x402 and the USD allowance in USDC | TESTNET-VERIFIED with software keys | [usdc-testnet.mjs](../x402/usdc-testnet.mjs) | [EVIDENCE 7.5](EVIDENCE.md) |
| **MCP** | An AI client asks "may I pay this?" | Verified locally: a scripted client, and one run where a real model planned the purchases. The server holds no key | [server.mjs](../sdk/mcp/server.mjs) | [script](v030/research-agent-script.json) · [model](v030/agent-desk-model-run.json) |
| **Gaian** | – | **PROPOSED, not integrated** ([what we found](v030/GAIAN_FEASIBILITY.md)) | – | – |

We are not partners of these projects and they have not endorsed us.

## Check it yourself
```bash
git clone --branch v0.3.0-alpha.6 --depth 1 https://github.com/kivancbeser/hybrid-pq-signer && cd hybrid-pq-signer && node scripts/verify.mjs --clean
```
This checks out the published release tag, so the code cannot change under you, and tests that commit in a temporary copy. It needs Node 22 and Rust, and no credentials. Local, mock and network checks are counted separately;
skipped and pending checks are listed and never counted as passed. More ways to test: [REVIEWER_QUICKSTART.md](v030/REVIEWER_QUICKSTART.md).

## Testnet evidence
Stellar testnet is reset from time to time. After a reset, old links stop working. These are records of past runs, with their dates.

| What | Date | Transaction |
|---|---|---|
| Agent buys data over x402 | 2026-12-19 | [f64c8caa…](https://stellar.expert/explorer/testnet/tx/f64c8caa1bfb2d1dd935609b7e90ffd43f64f64137f9e0aa83625d808434f6b0) |
| **AI model** (Claude) chooses and buys hourly prices, inside its limits | 2026-12-19 | [6f02e092…](https://stellar.expert/explorer/testnet/tx/6f02e092b7846109e6cf21971cd5dccf31335153681cfd980e779a4427b66458) |
| The same model asked for the daily prices; a script approved as the owner | 2026-12-19 | [cefbe307…](https://stellar.expert/explorer/testnet/tx/cefbe307baaf2e7c4c7e4e7469736a3b725df12ade6531b13df9365cd04dc366) |
| Agent pays 0.75 USDC | 2026-12-19 | [c8944a09…](https://stellar.expert/explorer/testnet/tx/c8944a09471bbf9c64cab28499c020e726f250b33a0a29113de62fae59e639c8) |
| Agent buys a report for 0.1 USDC over x402 | 2026-12-19 | [a6e696c2…](https://stellar.expert/explorer/testnet/tx/a6e696c26ce5fed10c6de8920563c329fb47e4f0bfee123fc3d9c279b1ce35aa) |
| Agent pays with a 2-of-3 split key (mpcium) | 2026-12-19 | [9d9c56bb…](https://stellar.expert/explorer/testnet/tx/9d9c56bb2d34973e9e52427bb40b70041e7f8196e019cbb2c468eaa175b84424) |
| Sale forwarded to the Fystack wallet | 2026-12-19 | [b70fe6bf…](https://stellar.expert/explorer/testnet/tx/b70fe6bf5e86358676b5d5e60af7823c9e5f758c27fb1b564c528d6d91349d7f) |
| Scripted research agent buys a sample | 2026-12-19 | [f0948939…](https://stellar.expert/explorer/testnet/tx/f0948939ef37fef7a1956f487b7ccec1bbb92eed6d39262b4d298aa200044b72) |
| Owner approves the larger purchase | 2026-12-19 | [13722bc6…](https://stellar.expert/explorer/testnet/tx/13722bc667f4ea99a3f46a4f28b3d89814e4513e3584f1f2a62bb88d92c6d041) |
| Account upgrade with a real Touch ID passkey (v0.1.x) | 2026-12-18 | [024bb88c…](https://stellar.expert/explorer/testnet/tx/024bb88c8b82edcdbad32150883601ccd49047bc4ef6207f559c3879494044f3) |

Current contracts: agent-policy v7 [`CD775F3B…`](https://stellar.expert/explorer/testnet/contract/CD775F3BRGMWAILJBRPFEDF4ZFXKJZOAHQ5EFZS7VFFO3KEQXYZTOPML),
agent-brake [`CC772AEV…`](https://stellar.expert/explorer/testnet/contract/CC772AEVOPQUJYL7KWT5RFF24BRTMCLIR47DKRXMUERP6MUMDBHOCM4Y).

## What was built when
The first public push was on 17 December 2026. Agents, the shared budget, the emergency stop, x402, MCP and both Fystack integrations were
published on 19 December. The git history shows each step.

## Known limits
- Not audited. AI tools helped to write and review the code; that is not a professional audit.
- **Agent payments inside the limits are not post-quantum protected.** The ML-DSA key protects large payments and every change ([matrix](v030/AUTHORIZATION_MATRIX.md)).
- An agent payment costs about 0.07 XLM in fees, its first one 0.55 XLM, mostly storage rent ([measurements](v030/BENCHMARKS.md)). Not suited to micropayments.
  An experimental contract, v8, cut the median fee of later payments by about 97% in our testnet test (33 payments per version), but adding an agent costs more. The demo and the SDK defaults use v7.
- 16 payments per agent and 64 per account in 24 hours.
- The automated runs use a software key. Touch ID was tested with v0.1.x, not yet with v0.3.
- The demo keeps the ML-DSA key in the browser. A product needs real key custody ([design](v030/KEY_MANAGEMENT.md)).
- USDC was tested on testnet only, with software keys. The real-model run is one recorded run.
- There are no users or customers yet.
