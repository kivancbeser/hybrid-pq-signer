// Writes web/agent-demo-evidence.json from the latest recorded agent E2E report (deployments/testnet-v030-exp.json
// -> lastE2E.report). Only public, recorded facts: scenario names, outcome, evidence kind, tx hashes, error codes.
// The console replays this record; it does not invent or re-run anything.
import { readFileSync, writeFileSync } from 'node:fs';
const ROOT = new URL('..', import.meta.url).pathname;
const dep = JSON.parse(readFileSync(`${ROOT}deployments/testnet-v030-exp.json`, 'utf8'));
const rep = JSON.parse(readFileSync(`${ROOT}${dep.lastE2E.report}`, 'utf8'));
const out = {
  source: dep.lastE2E.report, date: rep.date, network: rep.network, protocolVersion: rep.protocolVersion, standIns: rep.stand_ins,
  account: rep.account, contracts: rep.contracts, limits: rep.limits, rules: rep.rules, oraclePriceXlmUsd: rep.oraclePriceXlmUsd,
  steps: rep.results.map((r) => ({ name: r.name, expected: r.expected, pass: r.pass, evidence: r.evidence, hash: /^[0-9a-f]{64}$/.test(r.hash ?? '') ? r.hash : null,
    outcome: r.outcome, errors: r.errors ?? [] })),
  accountDeployTx: rep.accountDeployTx ?? null, merchant: rep.merchant, stranger: rep.stranger, testAsset: rep.testAsset ?? null,
};
writeFileSync(`${ROOT}web/agent-demo-evidence.json`, JSON.stringify(out, null, 2) + '\n');
console.log(`wrote web/agent-demo-evidence.json (${out.steps.length} steps from ${out.source})`);
