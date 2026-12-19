# Fystack Cloud sandbox as the x402 treasury

**Status: code and mock tests only. It has not been run against the real sandbox**, because that needs an account and an API key.
What was checked live on 2026-12-19, without an account: the sandbox's public `GET /networks` lists `STELLAR_TESTNET` as
active, and `GET /assets` lists XLM and Circle's testnet USDC for it.

The idea: agents pay the x402 merchant under our on-chain limits (money in), and the merchant's revenue sits in a Fystack
MPC wallet that only releases it through Fystack's approval policy (money out).

| Piece | API used |
|---|---|
| Create an MPC treasury wallet | `POST /wallets` (`wallet_type: mpc`) |
| Get its Stellar address and use it as the merchant's `payTo` | `GET /wallets/:id/deposit-address?asset_id=…` |
| Confirm the revenue arrived | `GET /wallets/:id/balance/:asset_id`, signed `deposit.confirmed` webhook |
| Request a payout | `POST /wallets/:id/request-withdrawal` with an idempotency key. Approval happens in Fystack, never here |

## Run it
1. Create a sandbox account at https://enterprise-sandbox.fystack.io and an API key (HMAC).
2. Store both values in the macOS Keychain. Each command asks for the value, so it does not end up in your shell history:
```bash
security add-generic-password -s hpq-fystack-sandbox -a api-key -w
```
```bash
security add-generic-password -s hpq-fystack-sandbox -a api-secret -w
```
3. Run the live check. It writes `evidence.json`:
```bash
node integrations/fystack-cloud/live.mjs
```

## Open questions only the live run can answer
- Does Fystack detect a deposit made by a **contract** account through the Stellar Asset Contract? Its docs describe classic payments.
- Does the deposit-address call accept a Stellar asset without `address_type`? The docs list evm, sol, tron and btc only.

The key is used server-side only, the client can only reach the sandbox host, and it has no code path that approves a withdrawal.
Tests: `node --test integrations/fystack-cloud/test.mjs`.
