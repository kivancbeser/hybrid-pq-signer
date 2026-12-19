// Fystack Cloud (SANDBOX only) as the treasury behind the x402 merchant: the merchant is paid straight into a Fystack
// MPC wallet on Stellar testnet, and money leaves it only through Fystack's own approval policy.
// SERVER-SIDE ONLY. Credentials come from the macOS Keychain or the environment, never from a file or the browser.
import { createHmac, createHash, createPublicKey, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';

export const SANDBOX = 'https://api.enterprise-sandbox.fystack.io/api/v1';
// Public values from GET /networks and GET /assets on the sandbox, read 2026-12-19.
export const STELLAR_TESTNET = { networkId: 'b2e6f9a1-3c7d-4e15-9a2b-8f4c1d6e0a55', code: 'STELLAR_TESTNET', assets: { XLM: 'c3f7a0b2-4d8e-4f26-8b3c-9e5d2f7a1b66', USDC: 'e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a5b' } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v, what) => { if (!UUID.test(v ?? '')) throw new Error(`${what} is not a UUID`); return v; };

/** Exact amount in the asset's smallest unit (Stellar: 7 decimals). No floating point anywhere. */
export const units = (v) => { if (!/^\d{1,12}(\.\d{1,7})?$/.test(String(v))) throw new Error('not a Stellar amount'); const [i, f = ''] = String(v).split('.'); return BigInt(i) * 10_000_000n + BigInt(f.padEnd(7, '0')); };

/** The same business operation always gives the same idempotency key (a name-based UUID, version 5, RFC 9562). */
export function operationId(walletId, reference) {
  if (typeof reference !== 'string' || !reference.trim()) throw new Error('reference must name the business operation, e.g. an invoice or sale id');
  const h = createHash('sha1').update(Buffer.from(uuid(walletId, 'wallet id').replaceAll('-', ''), 'hex')).update(`hpq-payout:${reference}`).digest().subarray(0, 16);
  h[6] = (h[6] & 0x0f) | 0x50; h[8] = (h[8] & 0x3f) | 0x80;
  return h.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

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
  /** Creates a withdrawal REQUEST. Fystack's policy and approvers decide; this code cannot approve.
   *  `reference` names the business operation, so a retry sends the same idempotency key instead of opening a second request. */
  requestPayout(walletId, { symbol = 'XLM', amount, to, reference }) {
    if (units(amount) <= 0n) throw new Error('amount must be positive');
    if (!/^G[A-Z2-7]{55}$/.test(to)) throw new Error('payout address must be a Stellar G-address');
    return this.call('POST', `/wallets/${uuid(walletId, 'wallet id')}/request-withdrawal`, { headers: { 'X-Idempotency-Key': operationId(walletId, reference) }, body: { asset_id: STELLAR_TESTNET.assets[symbol], amount, recipient_address: to } });
  }
}

const sort = (v) => Array.isArray(v) ? v.map(sort) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v;
/** Checks Fystack's Ed25519 signature over the canonical (key-sorted) JSON. */
export function verifyWebhook(body, signatureHex, publicKeyHex) {
  if (!/^[0-9a-f]{128}$/i.test(signatureHex ?? '') || !/^[0-9a-f]{64}$/i.test(publicKeyHex ?? '')) return false;
  const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKeyHex, 'hex')]), format: 'der', type: 'spki' });
  try { return verify(null, Buffer.from(JSON.stringify(sort(body))), key, Buffer.from(signatureHex, 'hex')); } catch { return false; }
}

const HASH = /^[0-9a-f]{64}$/;
const MAX_EARLY = 1000;
/**
 * Matches confirmed deposits to x402 sales by transaction hash, wallet, asset and exact amount (integer units).
 * Each event counts once. An event that arrives before its sale is recorded is kept and matched later.
 * `onChange(state)` runs after every change: store that state, then pass it back as `state` after a restart.
 */
export class Reconciler {
  #sales; #seen; #early; #onChange;
  constructor({ publicKey, walletId, state = {}, onChange = () => {} }) {
    this.publicKey = publicKey; this.walletId = walletId; this.#onChange = onChange;
    this.#sales = new Map(Object.entries(state.sales ?? {})); this.#seen = new Set(state.seen ?? []); this.#early = new Map(Object.entries(state.early ?? {}));
  }
  toJSON() { return { v: 1, sales: Object.fromEntries(this.#sales), seen: [...this.#seen], early: Object.fromEntries(this.#early) }; }
  #save(result) { this.#onChange(this.toJSON()); return result; }
  /** Records a settlement we sent. The same call again changes nothing; other terms for the same hash are an error. */
  expect(txHash, { amount, symbol = 'XLM' }) {
    if (!HASH.test(txHash ?? '')) throw new Error('txHash must be a transaction hash');
    const assetId = STELLAR_TESTNET.assets[symbol], want = units(amount).toString(), old = this.#sales.get(txHash);
    if (!assetId || want === '0') throw new Error('unknown asset or zero amount');
    if (old) { if (old.units !== want || old.assetId !== assetId) throw new Error('this settlement is already recorded with other terms'); return old.status; }
    const s = { units: want, assetId, status: 'expected' }; this.#sales.set(txHash, s);
    const early = this.#early.get(txHash); if (early) { this.#early.delete(txHash); s.status = this.#match(s, early); }
    return this.#save(s.status);
  }
  #match(s, p) { return p.walletId === this.walletId && p.assetId === s.assetId && p.units === s.units ? 'reconciled' : 'mismatch'; }
  receive(body, signature) {
    if (!verifyWebhook(body, signature, this.publicKey)) return 'bad-signature';
    if (body.event !== 'deposit.confirmed') return 'ignored';
    const p = body.payload ?? {}; let got;
    try { got = { walletId: p.wallet_id, assetId: p.asset_id, units: units(p.amount).toString() }; } catch { return 'malformed'; }
    if (!p.idempotency_key || !HASH.test(p.tx_hash ?? '')) return 'malformed';
    if (this.#seen.has(p.idempotency_key)) return 'duplicate';
    const s = this.#sales.get(p.tx_hash);
    if (!s && this.#early.size >= MAX_EARLY) return 'busy'; // not marked as seen: answer with an error so that it is sent again
    this.#seen.add(p.idempotency_key);
    if (!s) { this.#early.set(p.tx_hash, got); return this.#save('unknown-deposit'); }
    if (s.status !== 'reconciled') s.status = this.#match(s, got);
    return this.#save(s.status);
  }
  status(txHash) { return this.#sales.get(txHash)?.status ?? null; }
}
