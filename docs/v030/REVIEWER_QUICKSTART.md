# Reviewer quickstart (v0.3, experimental)

Short version for judges: [JUDGE_GUIDE.md](../JUDGE_GUIDE.md).

No API key, no paid service, no wallet, no funds and no private key are needed for any step below. Everything is
read-only against Stellar **testnet**. Three kinds of data are always labelled:

| Label | Meaning |
|---|---|
| **On-chain** | read from Stellar testnet just now |
| **Recorded** | a real testnet run from 2026-12-19, replayed from its report; confirmed steps link to the explorer |
| **Simulated** | computed locally; nothing touches the chain |

## 0. Two minutes: try it live
Open https://hybrid-pq-signer-experimental.vercel.app/, press **Start live demo**. The story and the scenarios below it send real testnet transactions from a
throwaway account and link each one to the explorer. The **Fystack** card at the bottom shows a recorded sandbox run; its button re-reads
the transactions from Stellar. Locally, the x402 shop also needs `(cd x402 && npm ci --ignore-scripts)`.

## 1. Five minutes: the console (local build)
```bash
node scripts/build-site.mjs
```
```bash
node scripts/serve-local.mjs 5181
```
Open http://localhost:5181/#console and press **Try the example account**. You see:
- who can act on the account (hybrid admin, delegated agents, emergency rule), with the limits read from the contract;
- each agent's budget use and the shared pool;
- the recorded agent run (40 steps): payments, refusals, human escalation, suspension, resume, revocation, and an
  admin mistake (agent key copied onto another rule) that the contract refuses.

## 2. Ten minutes: verify it yourself
```bash
node scripts/verify.mjs --testnet-read
```
Runs every contract and SDK test, checks pinned dependencies, licences and a secret scan, rebuilds nothing on-chain,
compares the release Wasm with the deployed Wasm, and re-reads the recorded transaction hashes from testnet. Result:
`verify-result.json`, with the exact source commit, whether the tree had local changes, and a category for each check (local, mock, browser, testnet).
`node scripts/verify.mjs --clean` tests the commit itself in a temporary copy. Skipped and pending checks are listed with their reasons, never counted as passed.
Build the release Wasm first (`stellar contract build` in `contracts/agent-policy` and `contracts/agent-brake`)
or the Wasm comparison is reported as skipped.

## 3. The AI-agent view (MCP, no LLM needed)
```bash
node sdk/examples/agent-mcp-deterministic.mjs CCOAY3OEL6WWURVDYUVXRUNXVOYMLKXIZQJZSWWXCEVQXUU4MJONY326 1 GBOZURZHADDH3XW74LYNPDOGNZSOQBYEUUEK72PUPX4XOCVIGJIFZXQ7
```
A scripted agent talks to the local MCP server over the real protocol and classifies three purchases as pay / ask a
human / refuse. It prints unsigned calls only. Setup for Claude Desktop and Claude Code: [MCP.md](MCP.md).

## 4. Reproduce each claim
**A = contract tests on your computer** (no network): `cd contracts/agent-policy && cargo test --locked`, same in `contracts/agent-brake`.
**B = your own testnet run** with a fresh account and your own throwaway keys (section 5).
**C = our recorded run**: [report](e2e-agent-testnet-2026-12-19T004928.json); step numbers below are its order.

| Claim | Steps in B and C | Expected |
|---|---|---|
| Agent delegation needs both owner keys | 2, 3–5 | passkey alone refused; passkey + ML-DSA confirmed |
| Allowed agent payment | 7, 18 | confirmed on-chain |
| Rejected agent payments (amount, recipient, token, approve, admin, replay) | 8–13, 19, 22 | refused by a signed simulation; nothing is submitted |
| Shared spending limit under concurrency | 23–25 | at most one of two simultaneous payments succeeds |
| Human hybrid authorization above the limit | 20 | confirmed with passkey + ML-DSA |
| Emergency suspension, and resume needing ML-DSA | 26–33 | passkey alone can stop, cannot resume |
| Revocation and expiry | 35–37 | the key no longer works |
| Agent key copied to another rule by an admin | 14–16 | refused with `WrongRule` (#5228) |
| MCP integration | section 3, `node scripts/test-mcp.mjs` | three purchases classified; no signing tool exists |

## 5. Your own testnet run (writes to testnet; about 5 minutes)
Needs Node 22, Rust with `wasm32v1-none` and stellar-cli 30.0.1. It uses Friendbot test XLM only. The contracts are already
deployed; the run creates a new smart account for you. The passkey is a software key, not a device.
```bash
(cd scripts && npm ci --ignore-scripts) && (cd sdk && npm ci --ignore-scripts)
```
```bash
stellar keys generate pq-deployer --network testnet --fund
```
```bash
./scripts/build-account-wasm.sh
```
```bash
cd scripts && HPQ_EPHEMERAL_KEYS=1 E2E_TESTNET_WRITE=1 node e2e-agent-testnet.mjs
```

## 6. Where to look in the code
| What | Where |
|---|---|
| Agent rules (caps, pool, allow-lists, expiry, revoke, suspend) and the agent-key verifier | `contracts/agent-policy/src/lib.rs` |
| Emergency brake (suspend, revoke only) | `contracts/agent-brake/src/lib.rs` |
| Contract tests against real OZ `do_check_auth` | `contracts/agent-policy/src/test_account.rs` |
| SDK planners, simulator, signatures | `sdk/src/agent.js` |
| Scanner and authorization profile | `sdk/src/scanner.js`, `sdk/src/account.js` |

## 7. The risk that remains: administrator misconfiguration
The limits belong to a **rule**. The account's admin (passkey + ML-DSA) can still add an agent's ed25519 public key to a
different rule through **another verifier**, or as a plain G-address signer. That rule does not go through agent-policy, so the
agent could then act without agent limits, possibly on the whole account. No contract of ours can see or stop this.
- Use a new key for every agent; never add that key anywhere else.
- Scan the account after every admin change; the scanner lists any reuse of an agent key.
- An agent or a passkey alone cannot create this situation.

## 8. What it does not claim
Testnet only. Not audited; reviews so far were AI-agent reviews ([REVIEW_v0.3.0.md](REVIEW_v0.3.0.md)). Agent
payments within limits are not post-quantum protected. The automated runs use a software P-256 passkey, not Touch ID.
Limitations: [AGENT_MODULE.md](AGENT_MODULE.md#limitations).
