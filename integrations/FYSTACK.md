# Using Hybrid PQ Signer with Fystack

Two separate integrations. They do not depend on each other. No partnership with or endorsement by Fystack is claimed.

| | Protect an agent's key | Manage a shop's revenue |
|---|---|---|
| Fystack product | **mpcium**, open-source engine | **Fystack Cloud**, hosted API (sandbox) |
| Who runs it | You | Fystack |
| What it protects | The agent's signing key: split over 3 nodes, 2 must sign | The shop's treasury: payouts need a person's approval |
| What we add | On-chain limits for that key: budget, recipients, expiry, emergency stop | Agents that can pay the shop only inside their limits, and a link from each sale to its deposit |
| Status | Verified on testnet, local three-node cluster | Sandbox API and merchant settlement verified. Withdrawal **requested, not completed** |
| Evidence | [evidence](fystack-mpc/evidence.json) | [evidence](fystack-cloud/evidence.json) |
| Code | [fystack-mpc/](fystack-mpc/README.md) | [fystack-cloud/](fystack-cloud/README.md) |

**Why both layers?** MPC answers "can one stolen machine sign?". The contract answers "what may a valid signature pay for?". An attacker who controls two
nodes still cannot pay an unknown address.

## 1. Agent key in mpcium
```bash
cd integrations/fystack-mpc && npm ci --ignore-scripts
```
Then follow [fystack-mpc/README.md](fystack-mpc/README.md) (Docker). The cluster there is for development: all nodes run on one computer, so it shows the
protocol, not real separation.

## 2. Shop treasury in Fystack Cloud
```
agent ──x402──▶ shop account ──normal payment, memo = sale hash──▶ Fystack wallet ──▶ request ──▶ a person approves ──▶ payout
```
Set up the key and run it: [fystack-cloud/README.md](fystack-cloud/README.md).

### Life of one sale
| State | Meaning | Source of truth |
|---|---|---|
| paid | The agent's payment is on the ledger; data is delivered | Stellar |
| forwarded | The shop sent the same amount to the treasury; `expect(hash, { amount })` records it | Stellar |
| reconciled | Fystack reports that transaction with the right wallet, asset and **exact** amount | Fystack webhook or list |
| mismatch | Same transaction, different wallet, asset or amount. A person must look | – |
| payout requested | One request per business reference | Fystack |
| payout completed | Fystack reports success **and** the payment is on the ledger | both |

- Amounts are compared as integers of 0.0000001, never as floating-point numbers.
- `requestPayout` needs a `reference`, such as an invoice number. The same reference always sends the same idempotency key, so a retry does not create a
  second request. Fystack's handling of a repeated key is documented by Fystack; we have not tested it live.
- `Reconciler` gives you its state after each change (`onChange`). Store it, and pass it back as `state` after a restart. An event that arrives before its
  sale is recorded is kept and matched later. Use one process per wallet, or add locking to your store.
- These webhook and restart rules are tested offline only. The live run read the deposit list instead.

### Limits of the settlement step
The sandbox did not list a deposit made directly by a smart account (one test, 2026-12-19). So the shop needs its own Stellar account, pays one more
transaction, and controls the money for a few seconds. Keep that key on the server.
