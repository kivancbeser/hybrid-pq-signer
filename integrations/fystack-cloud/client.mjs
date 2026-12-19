// Fystack Cloud (SANDBOX only) as the treasury behind the x402 merchant: the merchant is paid straight into a Fystack
// MPC wallet on Stellar testnet, and money leaves it only through Fystack's own approval policy.
// SERVER-SIDE ONLY. Credentials come from the macOS Keychain or the environment, never from a file or the browser.
import { createHmac, createPublicKey, verify, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';

export const SANDBOX = 'https://api.enterprise-sandbox.fystack.io/api/v1';
// Public values from GET /networks and GET /assets on the sandbox, read 2026-12-19.
export const STELLAR_TESTNET = { networkId: 'b2e6f9a1-3c7d-4e15-9a2b-8f4c1d6e0a55', code: 'STELLAR_TESTNET', assets: { XLM: 'c3f7a0b2-4d8e-4f26-8b3c-9e5d2f7a1b66', USDC: 'e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a5b' } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v, what) => { if (!UUID.test(v ?? '')) throw new Error(`${what} is not a UUID`); return v; };

const keychain = (account) => { try { return execFileSync('security', ['find-generic-password', '-s', 'hpq-fystack-sandbox', '-a', account, '-w'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return undefined; } };
export function credentials(env = process.env) {
  const apiKey = env.FYSTACK_API_KEY ?? keychain('api-key'), apiSecret = env.FYSTACK_API_SECRET ?? keychain('api-secret');
  if (!apiKey || !apiSecret) throw Object.assign(new Error('No Fystack sandbox credentials (Keychain service "hpq-fystack-sandbox" or FYSTACK_API_KEY / FYSTACK_API_SECRET).'), { code: 'NO_CREDENTIALS' });
  return { apiKey, apiSecret };
}

/** HMAC-SHA256 over method, path, timestamp and body; hex, then base64 (docs.fystack.io/authentication). */
export const signRequest = (secret, method, path, timestamp, body = '') =>
  Buffer.from(createHmac('sha256', secret).update(`method=${method}&path=${path}&timestamp=${timestamp}&body=${body}`).digest('hex')).toString('base64');

export class FystackSandbox {
  #secret;
  constructor({ apiKey, apiSecret, fetchImpl = fetch, now = Date.now }) { this.apiKey = apiKey; this.#secret = apiSecret; this.fetch = fetchImpl; this.now = now; }
  async call(method, path, { body, headers = {}, query = '' } = {}) {
    const text = body ? JSON.stringify(body) : '', ts = String(Math.floor(this.now() / 1000));
    const full = new URL(SANDBOX).pathname + path;
    const res = await this.fetch(SANDBOX + path + query, { method, body: text || undefined, redirect: 'error', signal: AbortSignal.timeout(20_000),
      headers: { 'content-type': 'application/json', 'ACCESS-API-KEY': this.apiKey, 'ACCESS-TIMESTAMP': ts, 'ACCESS-SIGN': signRequest(this.#secret, method, full, ts, text), ...headers } });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.success === false) throw Object.assign(new Error(`Fystack ${method} ${path}: HTTP ${res.status} ${String(json.message ?? '').slice(0, 160)}`), { status: res.status, fystackCode: json.code });
    return json.data ?? json;
  }
  createTreasury(name) { return this.call('POST', '/wallets', { body: { name, wallet_type: 'mpc', wallet_purpose: 'payment' } }); }
  walletStatus(id) { return this.call('GET', `/wallets/creation-status/${uuid(id, 'wallet id')}`); }
  /** The address type is left out: the docs list only evm/sol/tron/btc, and the asset id already implies Stellar. */
  async stellarAddress(walletId, symbol = 'XLM') {
    const { address } = await this.call('GET', `/wallets/${uuid(walletId, 'wallet id')}/deposit-address`, { query: `?asset_id=${STELLAR_TESTNET.assets[symbol]}` });
    if (!/^G[A-Z2-7]{55}$/.test(address ?? '')) throw new Error('Fystack did not return a Stellar address');
    return address;
  }
  balance(walletId, symbol = 'XLM') { return this.call('GET', `/wallets/${uuid(walletId, 'wallet id')}/balance/${STELLAR_TESTNET.assets[symbol]}`); }
  webhookKey(workspaceId) { return this.call('GET', `/workspaces/${uuid(workspaceId, 'workspace id')}/webhook-verification-key`).then((d) => d.public_key); }
  /** Creates a withdrawal REQUEST. Fystack's policy and approvers decide; this code cannot approve. Reuse `id` on retries. */
  requestPayout(walletId, { symbol = 'XLM', amount, to, id = randomUUID() }) {
    if (!/^\d+(\.\d{1,7})?$/.test(amount) || !(Number(amount) > 0)) throw new Error('amount must be a positive decimal with at most 7 places');
    if (!/^G[A-Z2-7]{55}$/.test(to)) throw new Error('payout address must be a Stellar G-address');
    return this.call('POST', `/wallets/${uuid(walletId, 'wallet id')}/request-withdrawal`, { headers: { 'X-Idempotency-Key': uuid(id, 'idempotency key') }, body: { asset_id: STELLAR_TESTNET.assets[symbol], amount, recipient_address: to } });
  }
}

const sort = (v) => Array.isArray(v) ? v.map(sort) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v;
/** Checks Fystack's Ed25519 signature over the canonical (key-sorted) JSON. */
export function verifyWebhook(body, signatureHex, publicKeyHex) {
  if (!/^[0-9a-f]{128}$/i.test(signatureHex ?? '') || !/^[0-9a-f]{64}$/i.test(publicKeyHex ?? '')) return false;
  const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKeyHex, 'hex')]), format: 'der', type: 'spki' });
  try { return verify(null, Buffer.from(JSON.stringify(sort(body))), key, Buffer.from(signatureHex, 'hex')); } catch { return false; }
}

/** Matches confirmed deposits to x402 sales by transaction hash, wallet, asset and amount; each event counts once. */
export class Reconciler {
  #sales = new Map(); #seen = new Set();
  constructor({ publicKey, walletId }) { this.publicKey = publicKey; this.walletId = walletId; }
  expect(txHash, { amount, symbol = 'XLM' }) { this.#sales.set(txHash, { amount, assetId: STELLAR_TESTNET.assets[symbol], confirmed: false }); }
  receive(body, signature) {
    if (!verifyWebhook(body, signature, this.publicKey)) return 'bad-signature';
    if (body.event !== 'deposit.confirmed') return 'ignored';
    const p = body.payload ?? {};
    if (!p.idempotency_key || this.#seen.has(p.idempotency_key)) return 'duplicate';
    const s = this.#sales.get(p.tx_hash);
    this.#seen.add(p.idempotency_key);
    if (!s) return 'unknown-deposit';
    if (p.wallet_id !== this.walletId || p.asset_id !== s.assetId || Number(p.amount) !== Number(s.amount)) return 'mismatch';
    s.confirmed = true; return 'reconciled';
  }
  status(txHash) { return this.#sales.get(txHash); }
}
