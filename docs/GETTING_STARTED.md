# Getting started (for judges)

Hybrid PQ Signer is testnet-only and unaudited. Nothing here touches real funds. About 10 minutes.

## A. In the browser (no install)

Open **https://hybrid-pq-signer.vercel.app/** (fallback: https://kivancbeser.github.io/hybrid-pq-signer/) in a current Chrome, Edge, Safari (16.4+) or Firefox (108+). Passkeys are tied to the site that created them: a passkey and account created on one URL do not appear on the other. The device needs a passkey (Touch ID, Windows Hello, a phone or a security key).

Your browser creates its own keys and a throwaway testnet fee payer funded by Friendbot. They stay in that browser's localStorage. No keys are shared with other visitors or with us. Clearing this site's data in the browser deletes them.

0. **Dashboard → Create with passkey** (one passkey prompt). The Dashboard can also deploy a fresh hybrid account; the steps below use the passkey created here.

1. **Scan, read-only.** Open **Scan & upgrade** and paste a testnet smart account. Try:
   - `CD3IFJ2RCWFKLYSX7D7XZHXLGAMFWIJQBBPNK24FKL53SELRCLWADMFZ` (created with a real Touch ID passkey) → *protected*
   - a classic `G…` address → *unsupported*
   - the XLM contract `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` → *unsupported*

2. **Upgrade an existing account in place.** Still on **Scan & upgrade**, run the steps in order. Each step asks for your passkey: 1 prompt for steps 1–2, 2 for step 3 (a refused corrupted signature, then the real test), 1 each for steps 4–5.
   1. **Create** a passkey-only account. It pays 20 XLM with the passkey alone; the scanner says *unprotected*.
   2. **Add** a passkey + ML-DSA admin rule. Nothing is removed; the scanner still says *unprotected*.
   3. **Test** the new rule with 1 stroop. A corrupted ML-DSA signature is refused first.
   4. **Protect** with a $2/24h passkey allowance rule.
   5. **Tighten**: remove the old passkey-only admin rule. The scanner now says *protected*, at the same address with the same balance.

   Step 6 **Use** switches the dashboard and the guided demo to the upgraded account.

3. **Guided demo.** Five scenarios, each with its expected outcome stated before you run it:
   - a small passkey payment succeeds;
   - a large passkey payment is refused (#5110);
   - the same large payment with passkey + ML-DSA succeeds;
   - splitting a payment does not get around the limit;
   - removing the rule with the passkey alone is refused (#3002).

   Every transaction links to stellar.expert, with its size and fee.

If something fails, the error shows the contract's error code, and whether it was refused in simulation (never submitted, no fee) or on-chain.

## B. From the command line (no keys needed)

Requires Node 20+, plus Rust and the stellar CLI 30+ for the contract tests.

```bash
git clone https://github.com/kivancbeser/hybrid-pq-signer.git && cd hybrid-pq-signer
node scripts/test-scanner.mjs                       # 19 scanner tests (no network)
(cd contracts/ml-dsa-verifier && cargo test)        # 6
(cd contracts/usd-tier-policy && cargo test)        # 18
cd sdk && npm ci --ignore-scripts
npm run typecheck && npm run consumer               # TypeScript check + read-only scan on testnet
node examples/scan-upgrade-protect.mjs              # full Scan → Upgrade → Protect on testnet (~2 min)
node test/security-testnet.mjs                      # bypass configurations + concurrent spending
```

Each run creates fresh testnet accounts via Friendbot and prints explorer links. Results from our own runs are in [EVIDENCE.md](EVIDENCE.md).

## What to look for

- **Address unchanged** after the upgrade: compare the explorer page before and after.
- **ML-DSA is tested before it becomes mandatory**: add → test → tighten, following Stellar's guide.
- **The scanner never says "protected" by default**: threshold policies, leftover rules, unknown verifiers or unreadable rules give *review* or *unprotected* (EVIDENCE §3).
- **Real Touch ID results are listed separately** from software-passkey runs (EVIDENCE §1).

Known limits: [SECURITY.md](../SECURITY.md) and README → Limitations.
