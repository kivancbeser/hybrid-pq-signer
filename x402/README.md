# x402 payments under on-chain limits (experimental, testnet)

A small merchant sells synthetic samples and real testnet readings over [x402](https://docs.x402.org) v2 (`exact` scheme on Stellar).
An AI agent buys from it with a restricted key. The price and payee in the 402 answer are **untrusted data**: the
account's contracts decide whether the agent may pay them.

```
agent ──GET──▶ merchant            402 + PAYMENT-REQUIRED (price, asset, payee)
agent signs one transfer           agent-policy checks recipient, caps, budget, expiry ─▶ refused? ask the owner
agent ──GET + PAYMENT-SIGNATURE──▶ merchant ──verify, settle──▶ facilitator ──▶ Stellar
                                   200 + data + PAYMENT-RESPONSE; the client re-reads the ledger and checks the receipt
```

## Run it
```bash
(cd sdk && npm ci --ignore-scripts) && (cd x402 && npm ci --ignore-scripts)
node x402/e2e.mjs                 # 10 steps on testnet, writes x402/evidence.json
E2E_TESTNET_WRITE=1 node x402/research-agent.mjs --approve   # one agent story with separate roles (docs/v030/MCP.md)
E2E_TESTNET_WRITE=1 node x402/agent-desk.mjs                  # a research task over real price data; --planner claude for a real model
E2E_TESTNET_WRITE=1 node x402/usdc-testnet.mjs                # the same limits with official testnet USDC
node x402/server.mjs              # only the merchant, http://127.0.0.1:4402/api/x402
```
In the web app: **Agent Playground → x402 shop**.

## A real model as the buyer
`agent-desk.mjs` holds the keys. The model only has the small tools in `agent-tools.mjs` (read the task, offers and permissions, evaluate, buy, ask the owner, report).
It can run as a command or as an MCP server; the read-only MCP server does the evaluation. [Recorded run](../docs/v030/agent-desk-model-run.json):
the model bought the hourly prices itself, asked the owner for the daily ones (6 XLM, above its limit) and left a cheaper offer from an address that was never allowed.
The owner in that run was a script with disposable keys, not a person. Keys and model are separate processes, which is not a sandbox: the on-chain limits are the real boundary.

## What is official and what is ours
- Encoding, verification and settlement: official `@x402/core` and `@x402/stellar` 2.34.0 (Apache-2.0), pinned and unmodified.
- Ours: the merchant, the client for smart accounts (`sdk/src/x402.js`) and the receipt check.

## Compatibility, measured on 2026-12-19
| Payer | Public facilitator (x402.org) | Same library, self-hosted |
|---|---|---|
| Owner, passkey-type key + ML-DSA | **verified and settled** | – |
| Agent under agent-policy v7 | refused: its fee ceiling is 50,000 stroops and the policy's checks cost more | **verified and settled** with a higher ceiling |
| Agent under agent-policy v6 | refused (fee) | refused: x402 allows no contract event except the token's `transfer`. v7 removed ours |

So agent payments do **not** work with the public facilitator today. The merchant falls back to its own facilitator only for
the fee reason; any other refusal is final. The scheme's verification is never skipped.

## Limits
- **Cost:** an agent payment costs the facilitator about 0.07 test XLM, its first one 0.55, almost all storage rent ([measured](../docs/v030/BENCHMARKS.md)). Not economical for micropayments.
- Testnet XLM and official testnet USDC ([recorded run](../docs/v030/usdc-testnet.json)). Other assets are refused by the client.
- The facilitator key is created in memory and funded by Friendbot. A real deployment needs a managed key and rate limits.
- No `upto` or session schemes, and no refunds.
