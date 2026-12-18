// Rebuilds docs/EVIDENCE.md from the JSON reports in docs/: node scripts/build-evidence.mjs
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
const D = new URL('../docs/', import.meta.url).pathname;
const j = (f) => JSON.parse(readFileSync(D + f, 'utf8'));
const latest = (re) => readdirSync(D).filter((f) => re.test(f)).sort().pop();
const tx = (h) => `[\`${h.slice(0, 10)}…\`](https://stellar.expert/explorer/testnet/tx/${h})`;
const c = (a) => `[\`${a}\`](https://stellar.expert/explorer/testnet/contract/${a})`;
const g = (a) => `[\`${a}\`](https://stellar.expert/explorer/testnet/account/${a})`;
const res = (x) => `${x.pass ? '✅' : '❌'} ${x.outcome}${x.error ? ' ' + x.error : ''}`;
const ev = (x) => x.hash ? tx(x.hash) : x.outcome === 'rejected' ? 'signed simulation, not submitted' : 'read-only call';

const touch = j('touchid-2026-12-17.json');
const touchV = j('touchid-vercel-2026-12-18.json');
const e2e = j('e2e-testnet-2026-12-17-user-wallet.json');
const up = j(latest(/^upgrade-existing-.*\.json$/));
const ex = j('sdk-example-2026-12-17.json');
const sec = j('security-testnet-2026-12-17.json');
const nest = j('nested-testnet-2026-12-17.json');
let md = `# Testnet evidence

Everything below happened on the Stellar **testnet** with test XLM. Rows marked "signed simulation, not submitted" were rejected by the contracts while simulating the fully **signed** transaction, so they cost nothing and have no hash.

Error codes: 3002 OZ \`UnvalidatedContext\` (rule not satisfied) · 3007 OZ \`DuplicateSigner\` · 5102 policy \`InvalidParams\` · 5105 policy \`NotAllowed\` · 5110 policy \`DailyLimitExceeded\` · \`Error(Auth, ExistingValue)\` nonce already used.

Contracts: ML-DSA verifier ${c(e2e.contracts.mldsa_verifier)} · USD tier policy ${c(e2e.contracts.usd_tier_policy)} · WebAuthn verifier ${c(e2e.contracts.p256_verifier)} · Reflector ${c(e2e.contracts.reflector)}.

## 1. Real device passkey (Touch ID)

${touch.note}

`;
for (const r of touch.runs) {
  md += `**${r.flow}** · account ${c(r.account)}\n\n| Step | Authorization | Evidence |\n|---|---|---|\n`;
  for (const s of r.steps) md += `| ${s.step} | ${s.auth} | ${s.hash ? tx(s.hash) : s.result} |\n`;
  md += '\n';
}
md += `The policy row is an admin change the account accepts only with both signers: a real Touch ID assertion verified on-chain by the OpenZeppelin WebAuthn verifier, together with an ML-DSA-44 signature.

### 1.1 Production domain: full in-place upgrade with Touch ID (${touchV.domain})

${touchV.note}

${touchV.runs.map((r) => `**${r.flow}** · account ${c(r.account)}\n\n| Step | Authorization | Evidence |\n|---|---|---|\n` + r.steps.map((s) => `| ${s.step} | ${s.auth} | ${s.hash ? tx(s.hash) : s.result} |`).join('\n') + (r.finalState ? `\n\n${r.finalState}` : '')).join('\n\n')}

| Upgrade steps | Before and after | Guided demo |
|---|---|---|
| ![](img/touchid-vercel-upgrade-steps.jpg) | ![](img/touchid-vercel-before-after.jpg) | ![](img/touchid-vercel-guided.jpg) |

## 2. Software passkey: recommended upgrade with the SDK (add → test → protect → tighten)

\`sdk/examples/scan-upgrade-protect.mjs\`, ${ex.date.slice(0, 10)}. Signer: ${ex.signer}. Account ${c(ex.account)} starts passkey-only; the ML-DSA key is proven on-chain before the old passkey-only admin rule is removed. Sizes are signed envelopes; fees are what the network charged (the first write to new storage includes rent).

| Step | Expected | Result | Evidence | Size | Fee (XLM) |
|---|---|---|---|---|---|
`;
const KEYS = ['smallPayment', 'largePayment', 'adminChange', 'upgradeCode'];
for (const x of ex.steps) { const m = ex.measurements.find((y) => y.label === x.label); md += `| ${x.label} | ${x.expect} | ${x.pass ? '✅' : '❌'} ${x.outcome}${x.error ? ' ' + x.error : ''} | ${x.hash ? tx(x.hash) : 'signed simulation, not submitted'} | ${m ? (m.envelopeBytes / 1024).toFixed(1) + ' kB' : ''} | ${m ? (m.feeChargedStroops / 1e7).toFixed(4) : ''} |\n`; }
md += `\n| Scan | Scanner | Passkey alone: small / large / admin / code upgrade | Rules | Balance |\n|---|---|---|---|---|\n`;
for (const s of ex.scans) md += `| ${s.label} | ${s.pass ? '✅' : '❌'} ${s.status} (${s.compatibility}) | ${KEYS.map((k) => (s.passkeyAloneCan[k] ? 'yes' : 'no')).join(' / ')} | ${s.rules.join(', ')} | ${s.balanceXlm} XLM |\n`;
md += `
## 3. Software passkey: adversarial configurations

\`sdk/test/security-testnet.mjs\`, ${sec.date.slice(0, 10)}. Each account is a real OZ v0.8.0 account on testnet. The scanner runs **before** the attack; the attack is a real passkey-only transaction. The threshold policy is OpenZeppelin's v0.8.0 example, deployed as a test fixture at ${c(sec.threshold_policy_fixture)}.

| Configuration | Passkey-alone attack | Scanner (before attack) | As expected |
|---|---|---|---|
`;
for (const r of sec.results.filter((x) => x.attack)) md += `| ${r.name} | ${r.attack.replace(/tx ([0-9a-f]{64})/, (_, h) => 'tx ' + tx(h))} | ${r.scanner} — ${r.issues.join(' ') || 'no issues'} | ${r.pass ? '✅' : '❌'} |\n`;
for (const r of sec.results.filter((x) => x.outcomes)) md += `\n**${r.name}** (${r.each_xlm} XLM each, prepared against the same state, submitted together): ${r.outcomes.map((o) => o.replace(/([0-9a-f]{64})/, (h) => tx(h))).join(' · ')}. Afterwards $${r.spentUsdAfter} of $${r.limitUsd} spent, ${r.recordedSpends} spend recorded — ${r.pass ? '✅ the allowance held' : '❌'}.\n`;
md += `
### Nested calls (payments made inside another contract)

\`sdk/test/nested-testnet.mjs\`, ${nest.date.slice(0, 10)}. A test-fixture contract (\`contracts/test-forwarder\`, deployed at ${c(nest.forwarder_fixture)}) moves the account's XLM from inside its own call. The SDK's signer refuses to sign such calls, so the test builds and signs the authorization entries itself, as a third-party dApp or an attacker could. Account ${c(nest.account)}: rule 0 passkey + ML-DSA, rule 1 passkey + $2 allowance.

| Case | Signers · rule ids | Result | Allowance used | As expected |
|---|---|---|---|---|
`;
for (const r of nest.results) md += `| ${r.name} (${r.amount_xlm} XLM ≈ $${r.amount_usd}) | ${r.signers.join(' + ')} · [${r.ruleIds.join(', ')}] | ${r.outcome.replace(/success ([0-9a-f]{64})/, (_, h) => 'success ' + tx(h))} | $${r.spentUsdBefore} → $${r.spentUsdAfter} | ${r.pass ? '✅' : '❌'} |\n`;
md += `\nA transfer reached through another contract still arrives at the account as a \`transfer\` context, so the policy prices and counts it. If the account must also authorize the outer call, that context matches no passkey-only rule (#3002) unless ML-DSA signs too.\n`;
md += `
## 4. Software passkey: earlier direct upgrade, failure paths, lockout

\`scripts/upgrade-existing-testnet.mjs\`, ${up.date}. **Earlier variant**: it adds the ML-DSA signer directly to the existing rule (\`add_signer\`), which makes ML-DSA mandatory before it has been tested. Stellar's guide recommends add → test → tighten instead (section 2), which the SDK and the web demo now use. This run remains evidence for interruption, failed second stage, wrong-key and key-rotation behaviour. Signer: ${up.signer} — produces real WebAuthn assertions, but it is **not** a device. Account ${c(up.account)} starts passkey-only and is upgraded **without a new address or moving funds**; payments go to ${g(up.recipient)}.

| Phase | Step | Expected | Result | Evidence |
|---|---|---|---|---|
`;
for (const x of up.results) md += `| ${x.phase} | ${x.name} | ${x.expect} | ${res(x)} | ${ev(x)} |\n`;
md += `\nOn-chain scans of the same address after each phase (sdk/src/scanner.js); the balance always equals ${up.funded_xlm} XLM funded minus the payments that succeeded:\n\n| Phase | Scanner | Passkey alone can: small / large payment / admin / code upgrade | Rules | Balance |\n|---|---|---|---|---|\n`;
const yn = (b) => b ? 'yes' : 'no';
for (const s of up.scans) md += `| ${s.phase} | ${s.pass ? '✅' : '❌'} ${s.status} | ${yn(s.passkeyAlone.smallPayment)} / ${yn(s.passkeyAlone.largePayment)} / ${yn(s.passkeyAlone.adminChange)} / ${yn(s.passkeyAlone.upgradeCode)} | ${s.rules} | ${s.balance_xlm} XLM |\n`;
md += `
What this shows:
- **Interrupted upgrade** (stage 1 done, stage 2 not): safe but degraded — the passkey alone can do nothing, passkey + ML-DSA still works. Retrying stage 1 is refused (\`DuplicateSigner\`), so a lost confirmation cannot add the signer twice.
- **Failed stage 2** (invalid params, or passkey-only authorization): refused, rule count unchanged, retry succeeds.
- **Lockout**: after stage 1 every admin action needs the registered ML-DSA key; another key cannot stand in. If that key is lost, admin changes are impossible and only passkey payments within the allowance remain (none before stage 2). Keys can be **rotated** while still held (add new, remove old with passkey + old + new).

## 5. Software passkey: adaptive payments end to end

\`scripts/e2e-testnet.mjs\`, ${e2e.date}. Smart account ${c(e2e.contracts.account)}; recipient ${g(e2e.recipient)}. Passkey allowance $${e2e.daily_limit_usd} per rolling 24h.

| # | Scenario | Expected | Result | Evidence |
|---|---|---|---|---|
`;
e2e.results.forEach((x, i) => { md += `| ${i + 1} | ${x.name} | ${x.expect} | ${res(x)} | ${ev(x)} |\n`; });
md += `\nAn identical run paying a fresh merchant wallet: \`docs/e2e-testnet-2026-12-17-merchant.json\`. ML-DSA cross-verification against Manatee's deployed verifier: \`docs/cross-verify-testnet-2026-12-17.txt\`.

## 6. Local tests

- \`cargo test\` in \`contracts/ml-dsa-verifier\` (6) and \`contracts/usd-tier-policy\` (18)
- \`node scripts/test-scanner.mjs\` (19 scanner cases: wrong upgrade order, add-test-tighten midway, leftover and self-scoped admin rules, threshold and other unknown policies, unknown verifiers, delegated signers, unreadable and expiring rules)
- \`cd sdk && npm run typecheck\`: \`index.d.ts\` and a TypeScript consumer compile with TypeScript 5.9.3 (\`npm run consumer\` runs it read-only against testnet)
- Policy unit tests cover allowance boundaries (exactly at the limit passes, one stroop more fails), rounding up, overflow, rolling-window expiry, splitting, missing/zero/negative/future/stale prices, non-transfer calls and the history cap.
`;
writeFileSync(D + 'EVIDENCE.md', md);
console.log('docs/EVIDENCE.md written');
