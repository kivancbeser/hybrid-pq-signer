# Fystack Cloud sandbox as the x402 shop's treasury

**Status: run against the real Fystack sandbox on Stellar testnet, 2026-12-19.** Evidence: [evidence.json](evidence.json).
This is Fystack's **hosted API**. It is independent of [fystack-mpc](../fystack-mpc/README.md), where we host Fystack's open-source engine ourselves
to protect an agent's key.

| Part | Status on 2026-12-19 |
|---|---|
| Fystack Cloud API (sandbox) | Verified: signed requests, wallet address, deposit list, withdrawal request |
| Merchant settlement | Verified on testnet |
| Withdrawal request | Created |
| **Withdrawal completion** | **Pending. Not verified**: no approval and no transaction yet |

On-chain limits control what an agent may pay **in**. Fystack's approval rules control what leaves the shop's wallet (**out**).

## The flow
| Step | How | Recorded result |
|---|---|---|
| 1. Agent buys data | x402, inside its `agent-policy` limits, paid to the shop's own Stellar account | [ec13cf9e…](https://stellar.expert/explorer/testnet/tx/ec13cf9e6bbf1c84d7290c6f6c78cb2b0dc35f477933a0929c77c048aae23162) |
| 2. Shop settles | Classic payment to the Fystack MPC wallet; **memo = hash of the sale** | [b70fe6bf…](https://stellar.expert/explorer/testnet/tx/b70fe6bf5e86358676b5d5e60af7823c9e5f758c27fb1b564c528d6d91349d7f) |
| 3. Fystack confirms | Transaction list, matched by hash, wallet, asset, direction and amount | `confirmed` |
| 4. Payout | `POST /wallets/:id/request-withdrawal`, then a person approves in the dashboard | Request created; **completion pending** |

## What we found: no direct deposits from a smart account
First the agent paid the Fystack wallet **directly**. The ledger shows the payment
([5650f494…](https://stellar.expert/explorer/testnet/tx/5650f494a4df4820b69a33fa007eced7d272156500cc4d466c8bfe54d4f809fc)), but Fystack did not list it or
add it to the balance, while it did list a normal payment to the same address. A smart account can only pay through a contract call, so **do not send
smart-account payments straight to a Fystack wallet**. We saw this in one sandbox test; Fystack may handle it differently elsewhere or later.

The workaround is step 2. Its cost: one more transaction, and the shop's own key controls the money for a few seconds. A real shop must keep that
key on its server and settle quickly. Only XLM was tested. Customers are not affected: the data is delivered after step 1.

## Files
| File | What it does |
|---|---|
| `client.mjs` | Signed API client, sandbox host only. It has no call that approves a payout |
| `settlement.mjs` | Builds the settlement payment, matches the deposit, checks payments on the ledger |
| `live.mjs` | Runs steps 1 to 4 |
| `payout.mjs` | Reads the payout after the approval, checks it on the ledger and updates the evidence |
| `test.mjs` | Offline tests: `node --test integrations/fystack-cloud/test.mjs` |

## Reconciliation rules
Exact integer amounts, one idempotency key per business reference, state that survives a restart, and one open withdrawal at a time (`live.mjs` stops if the
last one is still waiting). Life of a sale and details: [FYSTACK.md](../FYSTACK.md).

## Run it
1. Create an account at https://enterprise-sandbox.fystack.io and an MPC wallet in the dashboard.
2. Create an API key: type **Server Secret** (HMAC), role **Proposer**. That role requests payouts; it does not approve them.
3. Store both values in the macOS Keychain. Each command asks for the value:
```bash
security add-generic-password -s hpq-fystack-sandbox -a api-key -w
```
```bash
security add-generic-password -s hpq-fystack-sandbox -a api-secret -w
```
4. Run it. Both ids are in the dashboard:
```bash
node integrations/fystack-cloud/live.mjs <workspace-id> <wallet-id>
```
5. Approve the payout in the dashboard, then:
```bash
node integrations/fystack-cloud/payout.mjs <wallet-id>
```

## Limits
- Sandbox and testnet only. The public demo shows this recorded run; it has no Fystack key and does not call Fystack.
- The webhook reconciler in `client.mjs` is tested offline only. The live run polls the API instead.
- USDC was not tested.
- No partnership with or endorsement by Fystack is claimed.
