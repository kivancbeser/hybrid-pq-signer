# Prior art and how this project differs

Reviewed 2026-12-17 from public repositories and documentation. Rows other than OpenZeppelin's spending-limit policy and Manatee's verifier, which we read in source, are summaries of what those projects describe publicly. They may be incomplete or out of date. Corrections welcome.

| Project | What it does | Overlap with this project | Difference |
|---|---|---|---|
| **Stellar docs** — *Choosing an ML-DSA Setup*, *Adding ML-DSA to an Existing Account* | Official guidance: ML-DSA for sensitive actions only; upgrade existing accounts by add → test → tighten | The design idea and the upgrade order come from here | Guidance only. We ship a scanner, an upgrade planner that enforces the order, and a USD allowance policy |
| **Manatee Wallet** (Lightsail Network) | Passkey + ML-DSA smart-account wallet; ML-DSA verifier (MIT) | We reuse its verifier unchanged; signatures are format-compatible | A wallet, not infrastructure for other wallets. No USD allowance, scanner or upgrade planner |
| **OpenZeppelin `stellar-accounts` spending-limit policy** | Reusable policy: rolling-window limit on transfers, in token units | Same policy pattern: rolling window, transfer interception | Ours prices spending in **USD** via Reflector, shares one budget across rules and tokens, and gates the **passkey-only** path while large amounts need ML-DSA |
| **OpenZeppelin threshold policies** | m-of-n signer thresholds | — | A threshold below n can make ML-DSA optional. Our scanner flags it and our planner refuses it (shown on testnet) |
| **Nido / Perch** | Passkey + ML-DSA-65 policy framework | Hybrid passkey + ML-DSA authorization | No Reflector-priced cumulative allowance or account scanner described |
| **LATTICE** | OZ policy requiring ML-DSA per call; Ed25519; token-unit allowances | Policy-based ML-DSA on OZ accounts | Ours: passkey as everyday signer, USD pricing, upgrade path for existing accounts |
| **AegisQ** | Reflector USD limit inside a custom account | Oracle-priced limit | Custom account rather than a reusable OZ policy; no in-place upgrade of existing OZ accounts |
| **brunomlr/mldsa-smart-account-demo** | ML-DSA verifier for OZ accounts (demo) | ML-DSA External signer | No allowance, scanner or planner |
| **Agent spending-limit builds at Stellar hackathons** (e.g. StellarGuard, SpendGuard, Watchdog, OrbitSafe — Stellar Hacks: Agents; found via Stellar Raven/Scout, 2026-12-17) | On-chain spending rules for AI-agent wallets | Contract-enforced spending limits | Agent wallets with their own limit contracts; none of those found add post-quantum signatures or upgrade existing OZ accounts |
| **Crossmint smart wallets v3** (per Stellar docs, unreleased) | Upgrade and migration path for custom accounts | In-place upgrade | Different account family (custom `__check_auth`) |

## What we think is new

None of the parts is new on its own: hybrid signatures, in-place upgrades and spending limits all exist. To our knowledge, no public project combines them into reusable infrastructure for **existing** OZ smart accounts:

1. A **conservative scanner** that reports every authorization path still usable without ML-DSA, including threshold-policy and self-scoped admin bypasses, and never calls unknown setups secure.
2. An **upgrade planner** that follows add → test → protect → tighten, derives progress from chain state, and refuses configurations it cannot reason about.
3. A **cumulative, oracle-priced allowance** that decides when the post-quantum signature is required.

We make no claim to be first, and no claim about adoption or demand.
