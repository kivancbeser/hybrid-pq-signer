// Rolling-window follow-up for the v2 testnet run: run it MORE THAN 24 h after the spends recorded in
// docs/v2-testnet-*.json. Read-only: checks that spends older than 24 h no longer count.
//   node test/v2-rolling-check.mjs ../docs/v2-testnet-2026-12-18.json
import { readFileSync } from 'node:fs';
import { getAllowance } from '../src/index.js';
import { setup } from './lib/harness.mjs';
const rep = JSON.parse(readFileSync(process.argv[2]));
const { account, spends, checkAfter } = rep.rollingWindow;
if (Date.now() < Date.parse(checkAfter)) { console.log(`too early: run after ${checkAfter}`); process.exit(2); }
const { client } = await setup();
const b = await getAllowance(client, rep.policyV2, account);
const pass = b.spentUsd === 0 && b.spends.length === 0;
console.log(`${pass ? 'PASS' : 'FAIL'}  ${account}: ${spends.length} spend(s) recorded at ${new Date(spends[0].timestamp * 1000).toISOString()}; now spent ${b.spentUsd} USD, remaining ${b.remainingUsd}/${b.limitUsd} USD`);
process.exit(pass ? 0 : 1);
