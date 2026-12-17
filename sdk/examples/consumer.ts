// Minimal TypeScript consumer of the SDK: read-only Scan + allowance of any testnet account.
//   npm run consumer                       (scans the project's Touch ID demo account)
//   ACCOUNT=C... npm run consumer
// Uses a throwaway Friendbot account only as the source for read-only simulations; signs nothing.
import { Keypair } from '@stellar/stellar-sdk';
import { createClient, inspectAccount, getAllowance, TESTNET, TESTNET_CONTRACTS as C, type Inspection } from 'hybrid-pq-signer-sdk';

const account = process.env.ACCOUNT ?? 'CD3IFJ2RCWFKLYSX7D7XZHXLGAMFWIJQBBPNK24FKL53SELRCLWADMFZ';
const reader = Keypair.random();
await fetch(`${TESTNET.friendbot}?addr=${reader.publicKey()}`);
const client = createClient({ readSource: reader.publicKey() });

const insp: Inspection = await inspectAccount(client, account, { token: C.xlm });
if (!insp.supported) {
  console.log(`unsupported: ${insp.reason}`);
} else {
  console.log(`scan: ${insp.scan.status} · compatibility: ${insp.compatibility} · rules: ${insp.rules.map((r) => r.id).join(', ')}`);
  console.log('passkey alone can:', insp.passkeyAloneCan);
  for (const issue of insp.scan.issues) console.log(`  issue: ${issue}`);
  const hasPolicy = insp.rules.some((r) => r.policies.includes(C.usdTierPolicy));
  if (hasPolicy) {
    const a = await getAllowance(client, C.usdTierPolicy, account);
    console.log(`allowance: $${a.spentUsd} of $${a.limitUsd} used, $${a.remainingUsd} left (${a.spends.length} spends in 24 h)`);
  }
}
