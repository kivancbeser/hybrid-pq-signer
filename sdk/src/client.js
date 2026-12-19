// Network client: read-only views, plain transactions and smart-account (hybrid) authorization.
import { xdr, Address, Account, TransactionBuilder, Operation, rpc, hash, scValToNative } from '@stellar/stellar-sdk';
import { buf, authDigest, authPayload, assertInvocation, contractErrors, TxError } from './core.js';

export const TESTNET = { rpcUrl: 'https://soroban-testnet.stellar.org', passphrase: 'Test SDF Network ; September 2015', friendbot: 'https://friendbot.stellar.org' };

/**
 * @param {object} o
 * @param {string} [o.rpcUrl] @param {string} [o.passphrase]
 * @param {string} o.readSource any existing G… account, used as the source of read-only simulations
 * @param {number} [o.authValidityLedgers] signature expiration = latest ledger + this (default 100, ~8 min)
 */
export function createClient({ rpcUrl = TESTNET.rpcUrl, passphrase = TESTNET.passphrase, readSource, authValidityLedgers = 100, maxConcurrentReads = 6 } = {}) {
  const server = new rpc.Server(rpcUrl);
  const networkId = hash(buf(new TextEncoder().encode(passphrase)));
  const builder = (pub, seq, fee = '10000000') => new TransactionBuilder(new Account(pub, seq), { fee, networkPassphrase: passphrase });

  // Public RPCs shed load ("preflight queue full", 429, -32001): retry transient errors a few times, never contract errors.
  const TRANSIENT = /queue full|retry later|too many|429|503|timeout|timed out|ECONNRESET|fetch failed|network|exceeded processing/i;
  async function retry(fn, tries = 4) {
    for (let t = 0; ; t++) {
      try { return await fn(); }
      catch (e) { if (t >= tries - 1 || !TRANSIENT.test(String(e?.message ?? e))) throw e; await new Promise((r) => setTimeout(r, 800 * 2 ** t)); }
    }
  }

  // Simulation is read-only, so repeating it is safe. RPC overload can come back as a simulation "error"
  // (e.g. "preflight queue full; retry later"), not only as a thrown error: retry both. Contract rejections are
  // returned as they are.
  const simulate = (tx) => retry(async () => {
    const r = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(r) && TRANSIENT.test(r.error) && !/HostError|Error\(/.test(r.error)) throw new Error(r.error);
    return r;
  });

  // Read-only simulations never submit, so the source's sequence number does not matter: load it once.
  const sources = new Map();
  // Bounded concurrency for read-only calls: public RPCs shed load when bursts are too large.
  let inFlight = 0; const queue = [];
  const slot = () => (inFlight < maxConcurrentReads ? (inFlight++, Promise.resolve()) : new Promise((r) => queue.push(r)));
  const release = () => { const next = queue.shift(); if (next) next(); else inFlight--; };

  async function view(contractId, fn, args = [], source = readSource, { signal } = {}) {
    if (!source) throw new Error('createClient: readSource (an existing G… account) is required for read-only calls');
    if (signal?.aborted) throw new Error('aborted');
    if (!sources.has(source)) sources.set(source, retry(() => server.getAccount(source)).catch((e) => { sources.delete(source); throw e; }));
    const acct = await sources.get(source);
    const tx = builder(source, acct.sequenceNumber(), '100').addOperation(Operation.invokeContractFunction({ contract: contractId, function: fn, args })).setTimeout(60).build();
    await slot();
    let sim;
    try { if (signal?.aborted) throw new Error('aborted'); sim = await simulate(tx); } finally { release(); }
    if (rpc.Api.isSimulationError(sim)) throw new TxError(sim.error, contractErrors(sim.events));
    return scValToNative(sim.result.retval);
  }

  /** Submits a signed, assembled transaction and returns hash, result and measurements. */
  async function submit(tx, feePayer) {
    tx.sign(feePayer);
    const envelopeBytes = tx.toEnvelope().toXDR().length;
    const sent = await server.sendTransaction(tx);
    if (sent.status === 'ERROR') throw new TxError(`send failed: ${sent.errorResult?.result().switch().name}`, [], 'submitted');
    for (let i = 0; i < 60; i++) {
      const r = await server.getTransaction(sent.hash);
      if (r.status === 'SUCCESS') return { hash: sent.hash, result: r.returnValue, envelopeBytes, feeChargedStroops: Number(r.resultXdr?.feeCharged?.() ?? NaN), ledger: r.ledger };
      if (r.status === 'FAILED') throw new TxError(`transaction failed ${sent.hash}`, [], 'submitted', sent.hash);
      await new Promise((res) => setTimeout(res, 1000));
    }
    throw new TxError(`timeout waiting for ${sent.hash}`, [], 'submitted', sent.hash);
  }

  /** A transaction from the fee payer with no smart-account authorization (deploys, funding). */
  async function sendOp(feePayer, op) {
    const acct = await retry(() => server.getAccount(feePayer.publicKey()));
    const tx = builder(feePayer.publicKey(), acct.sequenceNumber()).addOperation(op).setTimeout(120).build();
    const sim = await simulate(tx);
    if (rpc.Api.isSimulationError(sim)) throw new TxError(sim.error, contractErrors(sim.events));
    return submit(rpc.assembleTransaction(tx, sim).build(), feePayer);
  }

  /**
   * Hybrid authorization preparation: simulates contractId.fn(args), checks the invocation, signs the
   * smart account's auth entry with `signers` under `ruleIds`, and re-simulates the SIGNED transaction.
   * Nothing is submitted. Contract rejections surface here as TxError(stage 'simulation') with the
   * inner codes (e.g. 3002 rule not satisfied, 5110 allowance exceeded).
   * @returns {Promise<{tx, signedAuth, unsignedEnvelopeBytes, minResourceFee, cpuInsns}>}
   */
  async function prepareAccountCall({ feePayer, account, contractId, fn, args, signers, ruleIds, onStep = () => {} }) {
    const acct = await retry(() => server.getAccount(feePayer.publicKey()));
    const seq = acct.sequenceNumber();
    const build = (op) => builder(feePayer.publicKey(), seq).addOperation(op).setTimeout(120).build();
    const sim = await simulate(build(Operation.invokeContractFunction({ contract: contractId, function: fn, args })));
    if (rpc.Api.isSimulationError(sim)) throw new TxError(sim.error, contractErrors(sim.events));
    const { sequence } = await server.getLatestLedger();
    const exp = sequence + authValidityLedgers;
    const auth = [];
    for (const entry of sim.result?.auth ?? []) {
      const creds = entry.credentials();
      if (creds.switch().name === 'sorobanCredentialsAddress' && Address.fromScAddress(creds.address().address()).toString() === account) {
        const ac = creds.address();
        assertInvocation(entry, contractId, fn, args);
        ac.signatureExpirationLedger(exp);
        const pre = xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(new xdr.HashIdPreimageSorobanAuthorization({
          networkId, nonce: ac.nonce(), signatureExpirationLedger: exp, invocation: entry.rootInvocation(),
        }));
        const payload = new Uint8Array(hash(pre.toXDR()));
        const digest = authDigest(account, payload, ruleIds);
        const signed = [];
        // Signers get the digest; agent signers (agent-policy v6) also need the payload and the rule ids it covers.
        for (const s of signers) { onStep(`signing with ${s.kind}…`); signed.push({ signer: s, sigData: await s.sign(digest, { signaturePayload: payload, ruleIds }) }); }
        ac.signature(authPayload(ruleIds, signed));
      }
      auth.push(entry);
    }
    onStep('simulating with signatures…');
    const tx = build(Operation.invokeContractFunction({ contract: contractId, function: fn, args, auth }));
    const sim2 = await simulate(tx);
    if (rpc.Api.isSimulationError(sim2)) throw new TxError(sim2.error, contractErrors(sim2.events));
    const assembled = rpc.assembleTransaction(tx, sim2).build();
    return { tx: assembled, signedAuth: auth, unsignedEnvelopeBytes: assembled.toEnvelope().toXDR().length,
      minResourceFee: Number(sim2.minResourceFee), cpuInsns: Number(sim2.transactionData?.build().resources().instructions() ?? NaN) };
  }

  /** prepareAccountCall + submit. */
  async function invokeAsAccount(o) {
    const p = await prepareAccountCall(o);
    (o.onStep ?? (() => {}))('submitting…');
    return { ...(await submit(p.tx, o.feePayer)), minResourceFee: p.minResourceFee, cpuInsns: p.cpuInsns };
  }

  return { server, passphrase, view, sendOp, submit, prepareAccountCall, invokeAsAccount };
}
