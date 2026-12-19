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
  view(contractId: string, fn: string, args?: xdr.ScVal[], source?: string, o?: { signal?: AbortSignal }): Promise<any>;
  sendOp(feePayer: Keypair, op: xdr.Operation): Promise<Submitted>;
  submit(tx: Transaction, feePayer: Keypair): Promise<Submitted>;
  /** Hybrid authorization preparation: signs and re-simulates; nothing is submitted. Throws TxError('simulation'). */
  prepareAccountCall(o: AccountCall): Promise<Prepared>;
  invokeAsAccount(o: AccountCall): Promise<Submitted & { minResourceFee: number; cpuInsns: number }>;
}
export function createClient(o?: { rpcUrl?: string; passphrase?: string; readSource?: string; authValidityLedgers?: number; maxConcurrentReads?: number }): Client;

// ------------------------------------------------------------------ scanner
export type RuleLevel = 'protected' | 'capped' | 'unprotected' | 'review' | 'inactive';
export interface ContextRule { id: number; name: string; context_type: [string, string?]; signers: any[]; policies: string[]; valid_until: number | null }
export interface PolicyCheck {
  ok: boolean; version?: 1 | 2; policy?: string; problems: string[]; notes: string[];
  config?: { oracle: string; token: string; asset: [string, string]; tokenDecimals: number; maxPriceAge: number; priceBandUsd?: [number, number] };
  price?: { usd: number; timestamp: number; ageSeconds: number; inBand?: boolean };
  budget?: { dailyLimitUsd: number; spentUsd: number; rules: number; /** unix s when every current spend left the 24 h window */ clearsAt: number | null };
  /** v2 only: this token's unit budget, in whole tokens */
  units?: { symbol?: string; limit: number; spent: number; rules: number; clearsAt: number | null };
}
export interface Approval { token: string; spender: string; amount: string }
export interface ApprovalScan { assessed: 'none' | 'partial' | 'complete'; reason: string; tokens: string[]; active: Approval[]; fromLedger?: number; toLedger?: number; spendersSeen?: number }
/** Evidence inspectAccount gathers. Without it, scanAccount never returns "protected". */
export interface Trust {
  accountWasm: 'tested' | 'untested' | 'unknown'; consistent: boolean;
  contracts: Record<string, string | null>; policyConfigs: Record<number, PolicyCheck>; approvals?: ApprovalScan;
}
/** issues: why the account is not "protected". caveats: limits that hold even when it is. */
/**
 * authorization: the account's own rules. approvals: external SEP-41 allowances (searched separately).
 * status (overall): 'protected' only when the rules are protected AND approval coverage is complete with none active;
 * protected rules with partial or no approval coverage are 'partial'.
 */
export interface Scan { status: 'protected' | 'partial' | 'review' | 'unprotected'; authorization: 'protected' | 'review' | 'unprotected';
  approvals: { coverage: 'none' | 'partial' | 'complete'; active: Approval[]; detail: string }; results: { rule: ContextRule; level: RuleLevel; reason: string }[]; issues: string[]; caveats: string[] }
export interface PasskeyAloneCan { smallPayment: boolean; largePayment: boolean; adminChange: boolean; upgradeCode: boolean }
export const PQ_VERIFIERS: Record<string, string>;
export const CLASSICAL_VERIFIERS: Record<string, string>;
export const USD_POLICY: string;
export const DUAL_LIMIT_POLICY: string;
export const ALLOWANCE_POLICIES: Record<string, 1 | 2>;
export function isAllowancePolicy(address: string): boolean;
/** Reviewed Wasm hash per trusted contract address. */
export const KNOWN_WASM: Record<string, string>;
export function isAdminScope(rule: ContextRule, account: string): boolean;
export function ruleContracts(rule: ContextRule): string[];
export function classifyRule(rule: ContextRule, ledger: number, account: string, trust?: Partial<Trust>): { level: RuleLevel; reason: string };
export function scanAccount(rules: ContextRule[], count: number, ledger: number, account: string, trust?: Partial<Trust>): Scan;
export function passkeyAloneCan(scan: Scan, account: string): PasskeyAloneCan;

// ------------------------------------------------------------------ account
export const TESTED_ACCOUNT_WASM: Record<string, string>;
export const TESTNET_CONTRACTS: { mldsaVerifier: string; webauthnVerifier: string; usdTierPolicy: string; reflector: string; xlm: string; dualLimitPolicy: string; usdc: string };
export const KNOWN_ORACLES: Record<string, string>;
export const SUPPORTED_ASSETS: Record<string, { symbol: string; asset: [string, string]; decimals: number; policyVersions: (1 | 2)[]; experimental?: boolean; issuer?: string; note: string }>;
export const RECOMMENDED_MAX_PRICE_AGE: number;
export type Inspection =
  | { account: string; supported: false; compatibility: 'unsupported'; reason: string }
  | { account: string; supported: true; mode: 'quick' | 'deep'; compatibility: 'tested' | 'interface-match' | 'unknown'; wasmHash: string | null; ledger: number; count: number;
      rules: ContextRule[]; trust: Trust; scan: Scan; fingerprint: string; passkeyAloneCan: PasskeyAloneCan; approvals?: ApprovalScan; balance?: bigint };
export function wasmHash(client: Client, contractId: string): Promise<string | null>;
export function configFingerprint(rules: ContextRule[], count: number): string;
/** mode 'quick': rules, code identity, policy configuration (approvals NOT searched). mode 'deep' (default): also recent approve events. */
export function inspectAccount(client: Client, account: string, o?: { token?: string; mode?: 'quick' | 'deep'; approvals?: boolean | { timeBudgetMs?: number; lookbackLedgers?: number; concurrency?: number };
  maxDailyLimitUsd?: number; onProgress?: (message: string) => void; onQuick?: (quick: Inspection) => void; signal?: AbortSignal }): Promise<Inspection>;
export function validatePolicyRule(client: Client, account: string, rule: ContextRule, o?: { maxDailyLimitUsd?: number; now?: number }): Promise<PolicyCheck>;
/** Best effort: RPC event history only (about 7 days), so `assessed` is never 'complete'. */
export function discoverApprovals(client: Client, account: string, tokens: string[], o?: { lookbackLedgers?: number; timeBudgetMs?: number; concurrency?: number; signal?: AbortSignal }): Promise<ApprovalScan>;
export function usdPolicyParams(o: { oracle: string; token: string; asset?: string | { stellar: string }; tokenDecimals?: number; dailyLimitUsd: number; maxPriceAge?: number }): xdr.ScVal;
export const POLICY_VERSIONS: Record<1 | 2, { name: string; address: string; wasm?: string; limits: string[] }>;
export const V2_ASSETS: Record<'XLM' | 'USDC', { token: string; issuer?: string; asset: [string, string]; decimals: number; band: [number, number]; experimental?: boolean }>;
/** Dual-limit (v2) policy params; exact decimal conversion. */
export function dualLimitParams(o: { oracle: string; token: string; asset: string | [string, string]; tokenDecimals?: number; dailyLimitUsd: number | string; dailyLimitUnits: number | string; priceBandUsd: [number | string, number | string]; maxPriceAge?: number }): xdr.ScVal;
export function allowanceRuleArgs(o: { token: string; everydaySigner: Signer; policy: string; params: xdr.ScVal; name?: string }): xdr.ScVal[];
/** Works with v1 and v2 policies. */
export function getAllowance(client: Client, policy: string, account: string): Promise<{ version: 1 | 2; limitUsd: number; spentUsd: number; remainingUsd: number; rules: number; spends: { timestamp: number; usd: number }[] }>;
/** v2 only: the per-token unit budget. */
export function getUnitAllowance(client: Client, policy: string, account: string, token: string, decimals?: number): Promise<{ limit: number; spent: number; remaining: number; rules: number; spends: { timestamp: number; units: number }[] }>;
/** Replaces an allowance rule (e.g. v1) by one under `toPolicy` (e.g. v2): removes the old rule FIRST, then adds the new one. */
/** v1 -> v2 (user-initiated). Throws err.code 'BUDGET_RESET' while the old window holds spends. resume: after the removal landed. OFF-CHAIN protection. */
export function planPolicyMigration(inspection: Inspection, o: { passkey: Signer; mldsa: Signer; token: string; toPolicy: string; params: xdr.ScVal; resume?: boolean; fromPolicy?: string }): UpgradeStep[];
/** Install or change limits under one policy; keeps rules already at the target, removes others first (one step at a time). */
export function planAllowanceChange(inspection: Inspection, o: { passkey: Signer; mldsa: Signer; policy: string; dailyLimitUsd: number; tokens: { token: string; dailyLimitUnits?: number; params: xdr.ScVal }[] }): UpgradeStep[];
export interface BudgetResetRisk { ruleId: number; policy: string; kind: 'usd' | 'units'; token?: string; spent: number | null; clearsAt: number | null }
export function budgetResetRisks(inspection: Inspection, removeRuleIds: number[]): BudgetResetRisk[];
/** Throws (code 'BUDGET_RESET', retryAfter, risks) when removing the rules would reset a budget holding spends. */
export function assertNoBudgetReset(inspection: Inspection, removeRuleIds: number[]): void;
export function recentPolicySpends(client: Client, policy: string, account: string, o?: { ledgers?: number; windowSeconds?: number; now?: number }): Promise<{ complete: boolean; count: number; lastSpendAt: number | null }>;
/** Throws (code 'BUDGET_RESET') if the policy recorded a spend for the account in the last 24 h, or the search failed. */
export function assertNoRecentSpends(client: Client, policy: string, account: string, o?: { ledgers?: number; windowSeconds?: number; now?: number }): Promise<{ complete: boolean; count: number; lastSpendAt: number | null }>;
export interface UpgradeStep { step: 'add' | 'test' | 'protect' | 'tighten' | 'revoke' | 'migrate-remove' | 'migrate-add' | 'limit-remove' | 'limit-add'; contractId: string; fn: string; args: xdr.ScVal[]; ruleIds: number[]; signers: ('passkey' | 'mldsa')[]; note: string; basedOn?: string | null;
  /** Re-checked by assertPlanCurrent right before sending. */ guard?: { removes?: number[]; noRecentSpends?: string } }
export interface TestEvidence { account: string; ruleId: number; signerKeys: string[]; hash: string; ledger?: number }
export function testEvidence(o: { account: string; ruleId: number; signers: Signer[]; hash: string; ledger?: number }): TestEvidence;
/** Next steps (add → test → protect → tighten) derived from chain state. Throws for configurations needing manual review. */
export function planUpgrade(inspection: Inspection, o: { passkey: Signer; mldsa: Signer; token: string; policy: string; params: xdr.ScVal; testEvidence?: TestEvidence; testAmount?: bigint; testRecipient: string; allowUntestedAccount?: boolean }): UpgradeStep[];
/** Re-inspects and throws if the account's rules changed since `step` was planned. */
export function assertPlanCurrent(client: Client, account: string, step: UpgradeStep, o?: { token?: string }): Promise<Inspection>;
/** Checks test evidence against the chain (success, account, rule id, signer keys). */
export function verifyTestEvidence(client: Client, evidence: TestEvidence): Promise<true>;
/** approve(account, spender, 0) through the hybrid rule. Never sent automatically. */
export function revokeApprovalStep(o: { account: string; token: string; spender: string; hybridRuleId: number; ledger: number }): UpgradeStep;
export function authorizationProfile(inspection: unknown, o?: { agentPolicies?: string[] }): { key: 'hybrid' | 'passkey-limited' | 'agent' | 'approvals' | 'unverified' | 'unlimited-classical' | 'unsupported'; title: string; ruleIds: number[]; details: string[]; risk: string }[];
/** False when a rule read from chain is not the OpenZeppelin ContextRule shape; such accounts are reported unsupported. */
export function validRuleShape(r: unknown): boolean;
