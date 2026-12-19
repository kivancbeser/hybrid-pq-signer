// An agent credential whose Ed25519 key never exists in one place: Fystack's mpcium cluster holds it in three
// shares and two nodes must cooperate for every signature. The result is an ordinary Ed25519 signature, so
// agent-policy verifies it on Stellar without any change to the contract.
import { connect } from 'nats';
import { MpciumClient, KeyType } from '@fystack/mpcium-ts';
import { createPublicKey, verify as edVerify, randomUUID } from 'node:crypto';

const here = new URL('.', import.meta.url).pathname;
const SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const verifies = (pk, msg, sig) => edVerify(null, msg, createPublicKey({ key: Buffer.concat([SPKI, pk]), format: 'der', type: 'spki' }), sig);

export async function connectCluster({ servers = 'nats://127.0.0.1:4322', keyPath = `${here}.state/event_initiator.key` } = {}) {
  const nc = await connect({ servers });
  const mpc = await MpciumClient.create({ nc, keyPath });
  const waiting = new Map();
  const settle = (id, ev) => { const w = waiting.get(id); if (!w) return; waiting.delete(id); clearTimeout(w.t); ev.result_type === 'success' || ev.result_type === 1 ? w.ok(ev) : w.no(new Error(ev.error_reason || ev.error_code || 'the MPC cluster refused')); };
  mpc.onWalletCreationResult((e) => settle(e.wallet_id, e));
  mpc.onSignResult((e) => settle(e.tx_id, e));
  await new Promise((r) => setTimeout(r, 1500)); // result consumers subscribe asynchronously
  const wait = (id, ms, what) => new Promise((ok, no) => waiting.set(id, { ok, no, t: setTimeout(() => { waiting.delete(id); no(new Error(`${what}: no answer from the cluster in ${ms / 1000} s`)); }, ms) }));
  return {
    /** Distributed key generation. Returns { walletId, publicKey } (32-byte Ed25519 key). */
    async createKey() {
      const id = randomUUID(); const p = wait(id, 90_000, 'key generation'); await mpc.createWallet(id);
      const e = await p; const publicKey = Buffer.from(e.eddsa_pub_key, 'base64');
      if (publicKey.length !== 32) throw new Error(`unexpected Ed25519 key length ${publicKey.length}`);
      return { walletId: id, publicKey };
    },
    /** Threshold signature over 32 bytes, checked locally before it is used. */
    async sign({ walletId, publicKey }, message, { timeoutMs = 45_000 } = {}) {
      // mpcium treats the message as an integer, so a leading zero byte would be dropped and the signature would cover
      // other bytes. Refuse instead; the caller signs again with a new nonce (1 in 256).
      if (message[0] === 0) throw Object.assign(new Error('message starts with a zero byte; retry with a new nonce'), { code: 'MPC_LEADING_ZERO' });
      const txId = await mpc.signTransaction({ walletId, keyType: KeyType.Ed25519, networkInternalCode: 'stellar:testnet', tx: Buffer.from(message).toString('base64') });
      const e = await wait(txId, timeoutMs, 'signing'); const sig = Buffer.from(e.signature, 'base64');
      if (sig.length !== 64 || !verifies(publicKey, Buffer.from(message), sig)) throw new Error('the cluster returned an invalid Ed25519 signature');
      return new Uint8Array(sig);
    },
    async close() { await mpc.cleanup(); await nc.close(); },
  };
}
