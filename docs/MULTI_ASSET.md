# Dual limits and XLM + USDC: research and design (v0.2.0 release candidate)

Status (2026-12-18, updated after the approved testnet deployment):
- The contract (`contracts/dual-limit-policy`) is implemented, unit-tested (24 tests) and **deployed to a
  separate testnet address** `CCUHZWDI27M2BJVRFXHU23XT74ULCMRMDEBSNSVQAU37PFZCWLZHZG32`. v1 is unchanged and no
  account was migrated.
- XLM under v2: verified on testnet (31 checks, [EVIDENCE §7](EVIDENCE.md)).
- USDC under v2: rule install, shared USD budget, separate unit budget, Reflector pricing (0.9997 USD, not a
  fixed 1 USD) and scanner validation verified on testnet on 2026-12-18. **USDC transfers verified on 2026-12-19** with
  Circle's testnet USDC: [19 of 19 checks](v030/usdc-dual-limit-testnet.json). Scope: testnet, software keys.
- The SDK (`dualLimitParams`, `V2_ASSETS`, `getUnitAllowance`, `planPolicyMigration`) and the web scanner read v2.

## Why two limits

The v1 policy has one limit, a rolling 24-hour amount in USD priced by Reflector. If the oracle
reported a price that was too low, the passkey alone could move more tokens than intended. v2 adds a
**per-token unit cap** that does not depend on any price, plus a **price sanity band** per asset. A
classical-only transfer must satisfy **both** limits, and the price must lie inside the band.
Otherwise the payment needs the hybrid rule (passkey + ML-DSA).

| Oracle fault | v1 | v2 |
|---|---|---|
| Price missing, zero, negative, future-dated or stale | refused | refused |
| Price too low, inside the band | allowance in tokens grows | capped by the unit limit (test `unit_cap_holds_when_the_oracle_price_is_wrongly_low`) |
| Price absurdly low or high, outside the band | used | refused (#5115) |
| Stablecoin de-peg, e.g. USDC at 0.90 with band 0.95–1.05 | used | refused until back in the band |

## Supported testnet infrastructure (verified 2026-12-18)

| Item | Value | How it was checked |
|---|---|---|
| Reflector testnet feed | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`, base `Other("USD")`, 14 decimals, 300 s resolution | on-chain `base()`, `decimals()`, `resolution()`; the address is also used by public Reflector tutorials. Reflector lists official addresses at https://reflector.network/oracles. |
| Assets in that feed | BTC, ETH, USDT, XRP, SOL, **USDC**, ADA, AVAX, DOT, MATIC, LINK, DAI, ATOM, **XLM**, UNI, EURC | on-chain `assets()` |
| USDC price (sample) | 0.99974885 USD | on-chain `lastprice(Other("USDC"))` |
| XLM token | native SAC `CDLZFC3S…HHGCYSC`, 7 decimals | on-chain |
| USDC token | Circle testnet issuer `GBBD47IF…ZLLFLA5`, SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`, 7 decimals, name `USDC:GBBD47IF…` | issuer from Circle's docs ([transfer USDC on Stellar](https://developers.circle.com/stablecoins/quickstarts/transfer-usdc-stellar), [USDC on test networks](https://developers.circle.com/stablecoins/usdc-on-test-networks)); SAC address derived with `Asset.contractId(TESTNET)`; `decimals()` and `name()` read on-chain |

Interpretation, and its limits:
- Reflector's `Other("USDC")` is a CEX/DEX market price of USDC. It is not a price of the testnet
  token, which Circle says has no financial value. Mapping the testnet SAC to that feed is a
  deliberate configuration choice for testing. It does not mean the testnet token is worth that
  much.
- On mainnet the mapping would have to name Circle's mainnet issuer explicitly (a different
  address). Any other token whose code is "USDC" is unsupported. The policy identifies assets by
  token contract address, and the SDK lists only the explicitly supported contracts (`V2_ASSETS`).
- Testnet resets would change contract addresses. Every address above must be re-checked before a
  deployment.

## Behaviour (implemented in the contract)

- **Shared USD allowance** across every rule and asset of the account (`Key::Usd(account)`).
  Splitting a payment across XLM and USDC does not reset or multiply it.
- **Independent unit cap** per account and token (`Key::Units(account, token)`). Several rules for
  the same token must use the same cap; install refuses with `LimitMismatch` otherwise.
- **Explicit mapping.** A rule names its token, its oracle asset, its decimals and its band.
- Install refuses:
  - a rule that does not target that token;
  - decimals that differ from the token's on-chain value;
  - an oracle with no price for the asset.
- **Fail closed.** No price, a stale or future-dated price, a price ≤ 0 or a price outside the band
  refuses the payment. An unsupported token has no rule, so it cannot be paid classically.
- **Rounding.** USD value is rounded up and unit amounts are exact. Totals exactly at a limit pass;
  one unit more fails.
- **Window.** A spend at time t counts until t + 24 h.
- **Concurrency.** Both budgets are ledger entries written by every accepted spend. Soroban runs
  transactions that write the same entry sequentially, so each payment is checked against the totals
  left by the previous one. Batched contexts in one authorization are enforced one after another,
  so they accumulate.
- **Archival.** The entries are persistent and extended on use. An archived entry is restored on
  access (CAP-0066), so archival cannot reset a budget.

## Tests (`cargo test --locked` in `contracts/dual-limit-policy`, 24 pass)

- Both limits:
  - within limits;
  - unit cap with a wrongly low price;
  - USD cap with units within the cap;
  - exact boundaries;
  - rounding (splitting never saves allowance);
  - split payments.
- Multi-asset:
  - USD shared across XLM and USDC;
  - independent unit caps;
  - USDC priced by the oracle (0.9998, not 1.0);
  - de-peg outside the band;
  - inclusive band edges;
  - an unknown token or a rule moving the wrong token.
- Oracle:
  - missing, stale, exact max age, future-dated, zero and negative prices;
  - extreme prices without overflow;
  - a huge amount;
  - a refused payment leaves budgets unchanged.
- Window boundary; history bound; signer completeness; `transfer`-only (no `approve`, no foreign
  `from`, no negative amount).
- Configuration:
  - invalid parameters;
  - limit mismatches;
  - a second rule sharing budgets;
  - a rule that must target its token;
  - uninstall keeps shared history until the last rule.
- Archival does not reset budgets; TTL is extended on use.

## Not done yet: what is blocked and why

1. **Live USDC transfers.** The test accounts need testnet USDC. Circle's faucet is a web form the maintainer
   has to use personally; buying USDC on the testnet DEX would be a trade, which this project does not automate.
   Prepared: a holder account with a USDC trustline, key in the macOS Keychain only:
   `GBZNNFC4MDZWWCBGGAL4WM5H7UKLDBX5IZKQM5KLSUUEJA4Z64GPWBT2`.
   Steps: open https://faucet.circle.com → **USDC** → network **Stellar Testnet** → paste that address →
   **Send 20 USDC** (one request per 2 hours). Then run `node sdk/test/multi-asset-testnet.mjs` and
   `node sdk/test/v2-testnet.mjs`: the 5 + 1 deferred checks run with real USDC.
2. **Rolling-window expiry on testnet:** done, verified 2026-12-19 ([EVIDENCE.md](EVIDENCE.md) 7.4).
3. **Web app:** reads and explains v2 accounts; creating v2 accounts from the web UI is not offered yet
   (the SDK example `sdk/examples/multi-asset-wallet.mjs` does it).
