# Can approval history be checked completely without paid infrastructure? (2026-12-18)

## Problem

A SEP-41 approval lets a spender call `transfer_from` without the account's signers. No policy sees it. The v0.2
scanner finds approvals from RPC `approve` events, but RPC keeps only about 7 days of events, so its coverage is
always "partial". Because of that, the overall scan result can never be "protected".

## Options checked

| Source | Free? | Covers | Notes |
|---|---|---|---|
| Public RPC `getEvents` | yes | ~7 days | Scans about 10,000 ledgers per request (observed today), so long searches need paging |
| Hubble (BigQuery `crypto-stellar.crypto_stellar`, table `history_contract_events`) | **No**: queries bill a Google Cloud project; there is a free tier, but this is still a billed service needing an account | Full history | [Hubble docs](https://developers.stellar.org/docs/data/analytics/hubble/data-catalog/data-dictionary/bronze/history-contract-events). Not used: paid service and account creation need approval |
| Public Galexie data lake (AWS Open Data, `s3://aws-public-blockchain/v1.1/stellar/ledgers/pubnet`) | Read access looks public; not verified | **Mainnet only**, from genesis | [Galexie](https://developers.stellar.org/docs/data/indexers/build-your-own/galexie). It is raw ledger metadata, so events must be decoded locally. No testnet copy was found |
| Self-hosted Galexie / RPC with a data lake | Software is free; storage and compute are ours | From the time we start | [RPC data lake integration](https://developers.stellar.org/docs/data/apis/rpc/admin-guide/data-lake-integration) |
| Third-party indexers (Dune, Flipside, Allium, Mercury) | Free tiers vary; they need accounts | Full | Not used (accounts and terms) |

## What was built (experimental, `sdk/src/approval-index.js`)

A **forward index** that runs locally and costs nothing:

- `newApprovalIndex({ startLedger })`, then `syncApprovalIndex(client, index)` at least once every few days. It
  records every `approve` event on testnet, for any contract.
- A sync failure records a **gap**. Coverage after a gap is "partial" and is never silently repaired.
- `indexCoverage` returns "complete" only when all three conditions hold:
  1. the index started at or before the account's creation ledger;
  2. there is no gap after that ledger;
  3. the index is less than 120 ledgers behind.
- `approvalsFromIndex` re-reads `allowance` live for every spender it has seen. Its result is labelled with
  `source: 'local-forward-index'`, and the scanner adds that caveat.

Scope caveat: "complete" covers tokens that emit standard SEP-41 `approve` events. A non-standard token could
grant allowances silently.

Practical use: wallets that **create** accounts, such as our Dashboard, can run the index from day one and give
their own accounts complete approval coverage. Older accounts stay "partial" unless they are backfilled from a
full-history source.

Tests: `node scripts/test-approval-index.mjs` (fake RPC, 9/9). It has not been run against testnet yet, because a
useful run needs to keep syncing over days.
