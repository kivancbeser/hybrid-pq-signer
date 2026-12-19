// Local micro-benchmarks (no network): agent simulator and scanner classification, plus release Wasm sizes.
// Methodology: warm-up 1,000 calls, then N timed calls with performance.now(); reports median of 5 batches.
import { readFileSync, statSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { simulateAgentPayment } from '../sdk/src/agent.js';
import { scanAccount } from '../sdk/src/scanner.js';

const NOW = 1_797_504_000, XLM = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC', SHOP = Keypair.random().publicKey();
const state = { now: NOW, suspended: false, maxPriceAge: 900, oracleDecimals: 14,
  agent: { revoked: false, expiresAt: NOW + 86_400, maxPerTxUsd: '5', dailyLimitUsd: '20', recipients: [SHOP], spentUsd24h: '0',
    tokens: { [XLM]: { symbol: 'XLM', decimals: 7, maxPerTxUnits: '50', dailyUnits: '200', priceBandUsd: ['0.01', '10'], spentUnits24h: '0' } } },
  pool: { limitUsd: '30', spentUsd24h: '0' }, prices: { [XLM]: { price: '0.1', timestamp: NOW } } };
const ACC = 'C' + 'A'.repeat(55);
const rules = Array.from({ length: 8 }, (_, i) => ({ id: i, name: `r${i}`, context_type: i % 2 ? ['CallContract', XLM] : ['Default'],
  signers: [['External', XLM, new Uint8Array(65)]], policies: [], valid_until: i ? 9_000_000 : null }));

function bench(name, fn, n = 20_000) {
  for (let i = 0; i < 1000; i++) fn();
  const batches = [];
  for (let b = 0; b < 5; b++) { const t0 = performance.now(); for (let i = 0; i < n; i++) fn(); batches.push((performance.now() - t0) / n * 1000); }
  batches.sort((a, b) => a - b);
  return { name, calls: n * 5, medianMicroseconds: +batches[2].toFixed(2) };
}
const out = {
  date: new Date().toISOString(), node: process.version, platform: `${process.platform}-${process.arch}`,
  results: [
    bench('simulateAgentPayment (allow)', () => simulateAgentPayment(state, { token: XLM, to: SHOP, amount: '10' })),
    bench('simulateAgentPayment (reject: recipient)', () => simulateAgentPayment(state, { token: XLM, to: XLM, amount: '10' })),
    bench('scanAccount (8 rules, no trust data)', () => scanAccount(rules, 8, 100, ACC, undefined), 5_000),
  ],
  wasm: Object.fromEntries(['agent-policy/target/wasm32v1-none/release/agent_policy.wasm', 'fn-guard-policy/target/wasm32v1-none/release/fn_guard_policy.wasm']
    .map((p) => `../contracts/${p}`).filter(existsSync)
    .map((p) => [p.split('/').pop(), { bytes: statSync(p).size, sha256: createHash('sha256').update(readFileSync(p)).digest('hex') }])),
};
console.log(JSON.stringify(out, null, 2));
