// Type declarations for hybrid-pq-signer-sdk (testnet-only, unaudited). Implementation: src/*.js
import type { xdr, Keypair, Transaction, rpc } from '@stellar/stellar-sdk';

// ------------------------------------------------------------------ helpers
export function buf(u8: Uint8Array): Uint8Array;
export function hex(u8: Uint8Array): string;
export function unhex(h: string): Uint8Array;
export function concat(...parts: Uint8Array[]): Uint8Array;
export function sym(s: string): xdr.ScVal;
export function bytes(b: Uint8Array): xdr.ScVal;
export function u32(n: number): xdr.ScVal;
export function addr(a: string): xdr.ScVal;
export function struct(obj: Record<string, xdr.ScVal>): xdr.ScVal;

// ------------------------------------------------------------------ signers
export interface Signer {
  kind: string;
  /** Verifier contract (C…) for OZ Signer::External. */
  verifier: string;
  /** key_data: 65-byte P-256 key (WebAuthn) or sha256(ML-DSA public key). */
  keyData: Uint8Array;
  /** Returns sig_data for the 32-byte OZ auth digest. */
  sign(digest: Uint8Array): Promise<Uint8Array>;
}
export interface WebAuthnAssertion { authenticatorData: Uint8Array; clientDataJSON: Uint8Array; signature: Uint8Array /* DER */ }
export const MLDSA_CONTEXT: Uint8Array;
/** ML-DSA-44, Manatee-compatible (key_data = sha256(pk), sig_data = pk || sig). Caller owns seed custody. */
export function mldsa44Signer(seedHex: string, verifier: string): Signer & { publicKey: Uint8Array };
/** Passkey signer; getAssertion must use challenge = digest and userVerification 'required'. */
export function webauthnSigner(o: { publicKey: Uint8Array; verifier: string; getAssertion(challenge: Uint8Array): Promise<WebAuthnAssertion>; kind?: string }): Signer;
/** Test helper: flips one signature byte; must be refused on-chain. */
export function corruptSigner(s: Signer): Signer;
export function derToCompactLowS(der: Uint8Array): Uint8Array;
export function signerScVal(s: Signer): xdr.ScVal;

// ------------------------------------------------------------------ OZ authorization
export function authDigest(account: string, signaturePayload: Uint8Array, ruleIds: number[]): Uint8Array;
export function authPayload(ruleIds: number[], signed: { signer: Signer; sigData: Uint8Array }[]): xdr.ScVal;
export function assertInvocation(entry: xdr.SorobanAuthorizationEntry, contractId: string, fn: string, args: xdr.ScVal[]): void;
export function contractErrors(events?: unknown[]): number[];
export class TxError extends Error { constructor(msg: string, codes?: number[], stage?: 'simulation' | 'submitted', hash?: string); codes: number[]; stage: 'simulation' | 'submitted'; hash?: string }

// ------------------------------------------------------------------ client
export const TESTNET: { rpcUrl: string; passphrase: string; friendbot: string };
export interface AccountCall {
  feePayer: Keypair; account: string; contractId: string; fn: string; args: xdr.ScVal[];
  signers: Signer[]; ruleIds: number[]; onStep?(msg: string): void;
}
export interface Prepared { tx: Transaction; signedAuth: xdr.SorobanAuthorizationEntry[]; unsignedEnvelopeBytes: number; minResourceFee: number; cpuInsns: number }
export interface Submitted { hash: string; result?: xdr.ScVal; envelopeBytes: number; feeChargedStroops: number; ledger?: number }
export interface Client {
  server: rpc.Server; passphrase: string;
  view(contractId: string, fn: string, args?: xdr.ScVal[], source?: string): Promise<any>;
  sendOp(feePayer: Keypair, op: xdr.Operation): Promise<Submitted>;
  submit(tx: Transaction, feePayer: Keypair): Promise<Submitted>;
  /** Hybrid authorization preparation: signs and re-simulates; nothing is submitted. Throws TxError('simulation'). */
  prepareAccountCall(o: AccountCall): Promise<Prepared>;
  invokeAsAccount(o: AccountCall): Promise<Submitted & { minResourceFee: number; cpuInsns: number }>;
}
export function createClient(o?: { rpcUrl?: string; passphrase?: string; readSource?: string; authValidityLedgers?: number }): Client;

// ------------------------------------------------------------------ scanner
export type RuleLevel = 'protected' | 'capped' | 'unprotected' | 'review' | 'inactive';
export interface ContextRule { id: number; name: string; context_type: [string, string?]; signers: any[]; policies: string[]; valid_until: number | null }
export interface Scan { status: 'protected' | 'review' | 'unprotected'; results: { rule: ContextRule; level: RuleLevel; reason: string }[]; issues: string[] }
export interface PasskeyAloneCan { smallPayment: boolean; largePayment: boolean; adminChange: boolean; upgradeCode: boolean }
export const PQ_VERIFIERS: Record<string, string>;
export const CLASSICAL_VERIFIERS: Record<string, string>;
export const USD_POLICY: string;
export function isAdminScope(rule: ContextRule, account: string): boolean;
export function classifyRule(rule: ContextRule, ledger: number, account: string): { level: RuleLevel; reason: string };
export function scanAccount(rules: ContextRule[], count: number, ledger: number, account: string): Scan;
export function passkeyAloneCan(scan: Scan, account: string): PasskeyAloneCan;

// ------------------------------------------------------------------ account
export const TESTED_ACCOUNT_WASM: Record<string, string>;
export const TESTNET_CONTRACTS: { mldsaVerifier: string; webauthnVerifier: string; usdTierPolicy: string; reflector: string; xlm: string };
export type Inspection =
  | { account: string; supported: false; compatibility: 'unsupported'; reason: string }
  | { account: string; supported: true; compatibility: 'tested' | 'interface-match'; wasmHash: string | null; ledger: number; count: number;
      rules: ContextRule[]; scan: Scan; passkeyAloneCan: PasskeyAloneCan; balance?: bigint };
export function inspectAccount(client: Client, account: string, o?: { token?: string }): Promise<Inspection>;
export function usdPolicyParams(o: { oracle: string; token: string; asset?: string | { stellar: string }; tokenDecimals?: number; dailyLimitUsd: number; maxPriceAge?: number }): xdr.ScVal;
export function allowanceRuleArgs(o: { token: string; everydaySigner: Signer; policy: string; params: xdr.ScVal; name?: string }): xdr.ScVal[];
export function getAllowance(client: Client, policy: string, account: string): Promise<{ limitUsd: number; spentUsd: number; remainingUsd: number; spends: { timestamp: number; usd: number }[] }>;
export interface UpgradeStep { step: 'add' | 'test' | 'protect' | 'tighten'; contractId: string; fn: string; args: xdr.ScVal[]; ruleIds: number[]; signers: ('passkey' | 'mldsa')[]; note: string }
/** Next steps (add → test → protect → tighten) derived from chain state. Throws for configurations needing manual review. */
export function planUpgrade(inspection: Inspection, o: { passkey: Signer; mldsa: Signer; token: string; policy: string; params: xdr.ScVal; tested?: boolean; testAmount?: bigint; testRecipient: string }): UpgradeStep[];
export function validRuleShape(r: unknown): boolean;
