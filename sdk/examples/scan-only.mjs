// Minimal wallet integration: read-only security scan of any smart account (Stellar testnet).
//   cd sdk && npm ci --ignore-scripts && node examples/scan-only.mjs C...
// Needs no keys: a throwaway Friendbot account is used only as the source of read-only simulations.
import { Keypair } from '@stellar/stellar-sdk';
import { createClient, TESTNET, TESTNET_CONTRACTS as C, inspectAccount } from '../src/index.js';

const account = process.argv[2];
if (!account) { console.error('usage: node examples/scan-only.mjs <C… smart account address>'); process.exit(2); }
const reader = Keypair.random().publicKey();
if (!(await fetch(`${TESTNET.friendbot}?addr=${reader}`)).ok) throw new Error('Friendbot failed');
const client = createClient({ readSource: reader });

const i = await inspectAccount(client, account, { token: C.xlm, onProgress: (m) => console.error(`… ${m}`) });
if (!i.supported) { console.log(`unsupported: ${i.reason}`); process.exit(0); }
console.log(`status: ${i.scan.status} · code: ${i.compatibility} · ${i.rules.length}/${i.count} rules · ledger ${i.ledger}`);
for (const r of i.scan.results) console.log(`  rule ${r.rule.id} (${r.rule.name}): ${r.level} — ${r.reason}`);
for (const x of i.scan.issues) console.log(`  issue: ${x}`);
for (const x of i.scan.caveats) console.log(`  caveat: ${x}`);
console.log('passkey alone can:', i.passkeyAloneCan);
