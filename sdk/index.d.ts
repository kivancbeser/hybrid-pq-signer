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
export function recentPolicySpends(client: Client, policy: string, account: string, o?: { ledgers?: number; windowSeconds?: number; now?: number; /** v2 only: count spends of this token */ token?: string }): Promise<{ complete: boolean; count: number; lastSpendAt: number | null }>;
/** Throws (code 'BUDGET_RESET') if the policy recorded a spend for the account in the last 24 h, or the search failed. */
export function assertNoRecentSpends(client: Client, policy: string, account: string, o?: { ledgers?: number; windowSeconds?: number; now?: number; /** v2 only: count spends of this token */ token?: string }): Promise<{ complete: boolean; count: number; lastSpendAt: number | null }>;
export interface UpgradeStep { step: 'add' | 'test' | 'protect' | 'tighten' | 'revoke' | 'migrate-remove' | 'migrate-add' | 'limit-remove' | 'limit-add'; contractId: string; fn: string; args: xdr.ScVal[]; ruleIds: number[]; signers: ('passkey' | 'mldsa')[]; note: string; basedOn?: string | null;
  /** Re-checked by assertPlanCurrent right before sending. */ guard?: { removes?: number[]; noRecentSpends?: string; token?: string } }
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

// ------------------------------------------------------------------ EXPERIMENTAL v0.3.0: agent spending
export const AGENT_POLICY_VERSION: number;
export const AGENT_LIMITS: { maxTokens: number; maxRecipients: number; maxDelegationSeconds: number; maxPriceAge: number; maxHistory: number; maxAgentSpends: number; maxAgents: number; windowSeconds: number };
export const AGENT_ERRORS: Record<number, string>;
type Dec = string | number;
export interface AgentTokenConfig { token: string; asset?: string | [string, string]; symbol?: string; decimals?: number; maxPerTxUnits: Dec; dailyUnits: Dec; priceBandUsd: [Dec, Dec] }
export interface AgentConfig { oracle?: string; maxPriceAge?: number; tokens: AgentTokenConfig[]; recipients: string[]; maxPerTxUsd: Dec; dailyLimitUsd: Dec; poolLimitUsd: Dec; expiresAt: number }
export function agentParams(c: AgentConfig & { oracle: string }): xdr.ScVal;
export function validateAgentConfig(c: AgentConfig, now?: number): string[];
export function agentUsdValue(amountUnits: bigint, tokenDecimals: number, priceRaw: bigint, oracleDecimals: number): bigint;
export interface AgentSimToken { symbol?: string; decimals: number; maxPerTxUnits: Dec; dailyUnits: Dec; priceBandUsd: [Dec, Dec]; spentUnits24h?: Dec; historyLen?: number }
export interface AgentSimState {
  now: number; suspended?: boolean; maxPriceAge?: number; oracleDecimals?: number;
  agent: { revoked?: boolean; expiresAt: number; maxPerTxUsd: Dec; dailyLimitUsd: Dec; recipients: string[]; spentUsd24h?: Dec; historyLen?: number; tokens: Record<string, AgentSimToken> };
  pool: { limitUsd: Dec; spentUsd24h?: Dec; historyLen?: number };
  prices?: Record<string, { price: Dec; timestamp: number } | undefined>;
}
export interface AgentSimResult {
  decision: 'allow' | 'needs-human' | 'reject'; error: string | null; code: number | null; why: string; simulated: true;
  checks: { check: string; ok: boolean; detail: string }[]; usd?: number;
  after?: { agentSpentUsd: number; poolSpentUsd: number; unitsSpent: number } | null;
}
/** Read-only model of contracts/agent-policy. The chain decides. */
export function simulateAgentPayment(state: AgentSimState, payment: { token: string; to: string; amount: Dec; fn?: string; from?: string }): AgentSimResult;
export interface AgentPlan { experimental: true; steps: { kind: string; fn: string; args: xdr.ScVal[]; authorizedBy: string }[] }
export function planAgentDelegation(o: { agentPolicy: string; agentSigner: { verifier: string; keyData: Uint8Array }; config: AgentConfig & { oracle: string }; validUntilLedger: number; name?: string; now?: number }): AgentPlan;
/** Change an agent: remove the whole rule, then add a new one. Never detach the policy (remove_policy). */
export function planAgentRemove(o: { ruleId: number }): { kind: 'agent-remove'; fn: string; args: unknown[]; authorizedBy: string };
export function planAgentReplace(o: { oldRuleId: number; agentPolicy: string; agentSigner: { verifier: string; keyData: Uint8Array }; config: AgentConfig & { oracle: string }; validUntilLedger: number; name?: string; now?: number }): AgentPlan;
export function planEmergencyRule(o: { /** v5: the emergency rule targets agent-brake, no policy. fn-guard form refused (EMERGENCY_CONFIG_UNSUPPORTED). */ agentBrake: string; passkeySigner: { verifier: string; keyData: Uint8Array }; name?: string }): AgentPlan;
export const AGENT_AUTH_MATRIX: { action: string; agent: string; passkey: string; hybrid: string; enforcedBy: string }[];
export function readAgentStatus(client: Client, agentPolicy: string, account: string, contextRuleId: number): Promise<{ revoked: boolean; expired: boolean; suspended: boolean; expiresAt: number; spentUsd24h: number; remainingUsd: number; poolSpentUsd24h: number; poolRemainingUsd: number }>;

// ------------------------------------------------------------------ EXPERIMENTAL v0.3.0: forward approval index
export interface ApprovalIndex { version: 2; network: string; startLedger: number; syncedTo: number; gaps: { from: number; to: number; reason: string }[]; approvals: Record<string, { owner: string; token: string; spender: string; ledger: number }> }
export function newApprovalIndex(o: { network: string; startLedger: number }): ApprovalIndex;
export function syncApprovalIndex(client: Client, index: ApprovalIndex, o?: { pageLimit?: number; window?: number; maxRequests?: number }): Promise<{ from: number; to: number; events: number; gap: { from: number; to: number; reason: string } | null; incomplete?: boolean }>;
export function indexCoverage(index: ApprovalIndex, o: { accountCreatedLedger?: number; latestLedger: number; maxLag?: number }): { coverage: 'complete' | 'partial'; reason: string };
export function approvalsFromIndex(client: Client, index: ApprovalIndex, account: string, o: { accountCreatedLedger?: number }): Promise<{ assessed: 'complete' | 'partial'; reason: string; active: { token: string; spender: string; amount: string }[]; spendersSeen: number; unreadable: number; source: 'local-forward-index' }>;

// ---- v0.3.0-exp additions (agent-policy v4; experimental testnet deployment, unaudited)
/** True when `r` has the native shape of an OZ ContextRule; anything else makes the account unsupported. */
export function validRuleShape(r: unknown): boolean;
/** The id OZ will assign to the next context rule (simulated add_context_rule; never the rule count). */
export function nextContextRuleId(client: Client, account: string, probeAddress?: string): Promise<number>;
/** Key data of an agent key bound to (account, ruleId): pk(32) || ruleId u32 BE || account ScAddress XDR. The verifier is agent-policy itself. */
export function boundAgentKeyData(o: { publicKey: Uint8Array; ruleId: number; account: string }): Uint8Array;
export function parseBoundAgentKeyData(keyData: Uint8Array): { publicKey: Uint8Array; ruleId: number; account: string } | null;
/** Passkey-only emergency call through the fn-guard rule: suspend or revoke, nothing else. Throws code EMERGENCY_ACTION_NOT_ALLOWED. */
export function planEmergencyCall(o: { agentBrake: string; agentPolicy?: string; account: string; emergencyRuleId: number; action: 'suspend' | 'revoke'; agentRuleId?: number }): { contractId: string; fn: string; args: unknown[]; ruleIds: number[]; signers: ['passkey']; confirm: string; experimental: true };
/** Resume after suspend: needs passkey + ML-DSA (hybrid admin rule). */
export function planResumeAgents(o: { agentPolicy: string; account: string; adminRuleId?: number }): { contractId: string; fn: 'resume'; args: unknown[]; ruleIds: number[]; signers: ['passkey', 'ml-dsa']; experimental: true };
export function liveHistory(history: { timestamp: number | bigint; value: number | bigint }[] | undefined, now: number): { count: number; spent: bigint; nextFreeAt: number | null };
/** Payments that can still be recorded in the rolling 24 h window (a count, not money). Pass the result of readAgentState. */
export function agentCapacity(state: any): { agentUsed: number | null; agentLeft: number | null; poolUsed: number; poolLeft: number; paymentsLeft?: number; nextFreeAt: number | null };
export function readAgentState(client: Client, agentPolicy: string, account: string, ruleId: number): Promise<Record<string, unknown>>;
export const AGENT_TESTNET: { network: 'testnet'; agentPolicy: string; agentPolicyV6: string; agentBrake: string; fnGuardPolicy: string; note: string };
export function authorizationProfile(inspection: unknown, o?: { agentPolicies?: string[]; ruleBoundAgentPolicies?: string[]; agentBrakes?: string[] }): { key: 'hybrid' | 'passkey-limited' | 'agent' | 'inert' | 'emergency' | 'approvals' | 'unverified' | 'unlimited-classical' | 'unsupported'; title: string; ruleIds: number[]; details: string[]; risk: string }[];
/** agent-policy (v6 and later) signature bytes: sig(64) ‖ signature_payload(32) ‖ rule ids (u32 BE, 1..8). */
export function agentSignature(sig64: Uint8Array, signaturePayload: Uint8Array, ruleIds: number[]): Uint8Array;
/** Agent signer for the SDK client; refuses to sign for any rule but its bound one (code AGENT_WRONG_RULE). */
export function agentSigner(o: { verifier: string; keyData: Uint8Array; ruleId: number; sign: (digest: Uint8Array) => Uint8Array | Promise<Uint8Array> }): { kind: 'agent'; ruleId: number; verifier: string; keyData: Uint8Array; sign(digest: Uint8Array, ctx?: { signaturePayload: Uint8Array; ruleIds: number[] }): Promise<Uint8Array> };

// ------------------------------------------------------------------ agent sessions and x402 (experimental, testnet)
export const SESSION_TESTNET: { accountWasm: string; mldsaVerifier: string; p256Verifier: string; reflector: string; tokens: Record<string, { token: string; decimals: number; band: [string, string] }> };
export interface AgentLimits { symbols: string[]; maxPerTxUnits: number | string; dailyUnits?: number | string; maxPerTxUsd: number | string; dailyLimitUsd: number | string; poolLimitUsd: number | string; recipients: string[]; lifetimeSeconds: number; /** shown in reports only, not on-chain */ purpose?: string }
/** An agent key held outside the session (HSM, MPC cluster). `sign` returns a 64-byte ed25519 signature over the digest. */
export interface ExternalAgentKey { publicKey: Uint8Array; sign(digest: Uint8Array): Promise<Uint8Array>; label?: string }
export interface AgentDecision { outcome: 'confirmed' | 'refused' | 'failed-on-chain'; hash: string | null; ruleId: number; code?: number | null; name?: string | null; message?: string }
export interface ApprovalRequest { readonly id: string; readonly ruleId: number; readonly agent: string; readonly account: string; readonly symbol: string; readonly token: string; readonly to: string; readonly amount: string; readonly units: string; readonly reason?: string; readonly x402: string | null; readonly createdAt: number }
export class AgentSession {
  constructor(o?: { client?: Client; state?: Record<string, unknown>; contracts?: Record<string, unknown>; passkeySigner?: unknown; fetchImpl?: typeof fetch; onStep?: (text: string) => void });
  readonly account: string;
  toJSON(): Record<string, unknown>;
  create(o?: { ownerKind?: 'software' | 'passkey'; passkey?: unknown; startXlm?: number }): Promise<{ account: string; deployHash: string; fundHash: string }>;
  enableEmergency(): Promise<{ hash: string; ruleId: number }>;
  addAgent(name: string, limits: AgentLimits, external?: ExternalAgentKey | null): Promise<{ name: string; ruleId: number; publicKey: string; hash: string }>;
  /** Removes the agent's whole rule, then adds a new one with a new key. The shared budget keeps its history. */
  replaceAgent(ruleId: number, name: string, limits: AgentLimits, external?: ExternalAgentKey | null): Promise<{ name: string; ruleId: number; publicKey: string; hash: string; removedRuleId: number; removedHash: string }>;
  removeAgent(ruleId: number): Promise<{ outcome: 'confirmed'; hash: string; ruleId: number }>;
  /** Moves tokens held by the fee payer itself into a smart account. */
  fundToken(p: { symbol?: string; to?: string; amount: string }): Promise<{ outcome: 'confirmed'; hash: string }>;
  agentPay(ruleId: number, p: { symbol?: string; to: string; amount: string }): Promise<AgentDecision>;
  explain(ruleId: number, p: { symbol?: string; to: string; amount: string }): Promise<{ state: unknown; sim: unknown }>;
  readAgent(ruleId: number): Promise<Record<string, unknown>>;
  requestApproval(p: { ruleId: number; symbol?: string; to: string; amount: string; reason?: string; x402?: string | null }): ApprovalRequest;
  approve(r: ApprovalRequest): Promise<{ outcome: 'confirmed'; hash: string; ruleId: number }>;
  suspend(): Promise<{ hash: string }>;
  revoke(ruleId: number): Promise<{ hash: string }>;
  resume(): Promise<{ hash: string }>;
  balance(symbol?: string): Promise<string>;
}
export function agentRefusalAdvice(name: string | null | undefined): { human: boolean; text: string };
export function explainRefusal(codes?: number[]): { code: number | null; name: string | null };
export function parseAmount(x: string | number, decimals?: number): bigint;
export function formatAmount(v: bigint | string | number, decimals?: number): string;
export interface X402Offer { resource: unknown; requirement: { scheme: 'exact'; network: string; amount: string; asset: string; payTo: string; maxTimeoutSeconds: number }; symbol: string; amount: string; error?: string }
export function readPaymentRequired(res: Response, o: { tokens: Record<string, { token: string; decimals: number }> }): Promise<X402Offer>;
/** One x402 purchase by an agent rule, or by the owner for one previously approved request. Verifies the receipt on the ledger. */
export function payX402(session: AgentSession, url: string, o: { by: number | 'owner'; approved?: ApprovalRequest | null; fetchImpl?: typeof fetch; onStep?: (kind: string, text: string, offer?: X402Offer) => void }): Promise<{ outcome: 'paid' | 'refused' | 'declined' | 'unverified-receipt'; hash?: string | null; offer: X402Offer; code?: number | null; name?: string | null; data?: unknown }>;
