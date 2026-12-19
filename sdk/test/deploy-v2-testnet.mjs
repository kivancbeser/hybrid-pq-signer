// Deploys the dual-limit policy v2 (and the TEST-ONLY settable oracle fixture) to NEW testnet addresses.
// Existing deployments are not touched. A throwaway Friendbot deployer is used; its key is never stored.
//   node test/deploy-v2-testnet.mjs   -> writes ../deployments/testnet-v2.json
import { readFileSync, writeFileSync } from 'node:fs';
import { Operation, Address, xdr, scValToNative, hash } from '@stellar/stellar-sdk';
import { hex } from '../src/index.js';
import { setup } from './lib/harness.mjs';

const { feePayer, client } = await setup();
const wasm = (p) => readFileSync(new URL(p, import.meta.url));
const out = { network: 'testnet', date: new Date().toISOString(), note: 'Separately versioned v2 deployment; v1 contracts unchanged.' };
async function deploy(name, bytes, constructorArgs = []) {
  const up = await client.sendOp(feePayer, Operation.uploadContractWasm({ wasm: bytes }));
  const wasmHash = hash(bytes);
  const dep = await client.sendOp(feePayer, Operation.createCustomContract({ address: new Address(feePayer.publicKey()), wasmHash,
    salt: Buffer.from(crypto.getRandomValues(new Uint8Array(32))), constructorArgs }));
  out[name] = { address: scValToNative(dep.result), wasmHash: hex(wasmHash), uploadTx: up.hash, deployTx: dep.hash, uploadFeeStroops: up.feeChargedStroops, deployFeeStroops: dep.feeChargedStroops };
  console.log(name, out[name]);
}
await deploy('dualLimitPolicy', wasm('../../contracts/dual-limit-policy/target/wasm32v1-none/release/dual_limit_policy.wasm'));
await deploy('testOracle', wasm('../../contracts/test-oracle/target/wasm32v1-none/release/test_oracle.wasm'), [xdr.ScVal.scvU32(14)]);
out.testOracle.note = 'TEST FIXTURE ONLY: anyone can set its prices. Never trusted by the scanner.';
writeFileSync(new URL('../../deployments/testnet-v2.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
