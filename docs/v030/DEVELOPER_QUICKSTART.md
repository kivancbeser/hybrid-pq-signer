# Developer quick start (v0.3, testnet, unaudited)

Five minutes to a working agent with limits. You need Node 20 or newer. No wallet, no key and no funds of your own.

```bash
git clone --branch v0.3.0-alpha.6 https://github.com/kivancbeser/hybrid-pq-signer && cd hybrid-pq-signer
```
```bash
(cd sdk && npm ci --ignore-scripts) && (cd x402 && npm ci --ignore-scripts)
```
```bash
E2E_TESTNET_WRITE=1 node sdk/examples/agent-quickstart.mjs
```
You should see one confirmed payment, one refusal (`RecipientNotAllowed`), an emergency stop and a refusal after it (`Suspended`).

## The idea in one picture
```mermaid
flowchart LR
  subgraph Untrusted["Not trusted"]
    LLM["AI model"]
    SHOP["Shop and its invoice"]
  end
  subgraph You["Your process"]
    MCP["MCP server<br/>read-only, no key"]
    KEY["Agent key<br/>limited"]
  end
  subgraph Owner["Owner's devices"]
    PK["Passkey + ML-DSA"]
  end
  subgraph Chain["Stellar: the final decision"]
    POL["agent-policy"]
    ADM["Admin rule"]
  end
  SHOP -- "price, payee" --> LLM
  LLM -- "may I pay this?" --> MCP
  LLM -- "plan" --> KEY
  KEY -- "signature" --> POL
  PK -- "exact approval" --> ADM
```
A wrong plan, a false invoice or a stolen agent key can spend at most what `agent-policy` allows.

## Choose your integration
| You build | Start with | Runs on testnet? |
|---|---|---|
| An agent platform | [`agent-quickstart.mjs`](../../sdk/examples/agent-quickstart.mjs), below | Yes |
| An agent that buys data | [`x402/research-agent.mjs`](../../x402/research-agent.mjs): reasoning, checking, signing, approval as separate parts | Yes |
| A wallet | [`scan-upgrade-protect.mjs`](../../sdk/examples/scan-upgrade-protect.mjs) and the [integration guide](../INTEGRATION.md) | Yes |
| A shop or paid API | [`x402/server.mjs`](../../x402/server.mjs) and [x402/README.md](../../x402/README.md) | Yes |
| A treasury with Fystack | [integrations/FYSTACK.md](../../integrations/FYSTACK.md) | Sandbox |

### Agent platform
```js
import { AgentSession } from './sdk/src/index.js';
const session = new AgentSession({});
await session.create(); await session.enableEmergency();
const agent = await session.addAgent('buyer', { symbols: ['XLM'], maxPerTxUnits: 2, maxPerTxUsd: '1',
  dailyLimitUsd: '2', poolLimitUsd: '5', recipients: [shop], lifetimeSeconds: 3600 });
const r = await session.agentPay(agent.ruleId, { to: shop, amount: '0.5' });
// r.outcome: 'confirmed' | 'refused' | 'failed-on-chain'; r.name: e.g. 'RecipientNotAllowed'
// A thrown "timeout waiting for <hash>" means: sent, outcome unknown. Look the hash up before you pay again.
```
`AgentSession` keeps throwaway keys in memory: it is for tests and demos. In a product, build the calls with `planAgentDelegation`, sign with
your own custody, and pass an agent signer as `{ publicKey, sign, label }` (third argument of `addAgent`). The Fystack MPC example does this.

### When a payment is not confirmed
A payment you signed may still arrive later. Treat "no answer" as unknown, not as failed, and never repeat it automatically.
For x402, a successful transaction is not enough: call `verifyReceipt(session, hash, { asset, payTo, amount })` with the terms you agreed to,
because the shop chooses the hash it returns. All states: [PAYMENT_STATES.md](PAYMENT_STATES.md).

### AI client (MCP)
```json
{ "mcpServers": { "hybrid-pq-signer": { "command": "node", "args": ["/ABSOLUTE/PATH/hybrid-pq-signer/sdk/mcp/server.mjs"] } } }
```
Tools and setup: [MCP.md](MCP.md). The server cannot sign or send. Your process pays with `payX402()` and the agent's key.

### Wallet: upgrade an existing account
Add → test → protect → tighten. Each step is read back from the chain, so an interrupted upgrade continues where it stopped.

| Interrupted after | State of the account | What happens on the next run |
|---|---|---|
| nothing / add | Old key still works alone | Offers the test |
| test | New rule proven, old key still works alone | Re-check the recorded test transaction (`verifyTestEvidence`), then protect |
| protect | Allowance installed, old key still works alone | Offers tighten |
| tighten | Old path removed | Done |

## Before you create an agent
| Limit | Value |
|---|---|
| Agents per account | 4 |
| Payments one agent can record in 24 h | 16 |
| Payments all agents can record in 24 h | 64 |
| Tokens / recipients per agent | 4 / 16 |
| Longest permission | 30 days |

`agentCapacity(await session.readAgent(ruleId))` returns what is left. Fees: [BENCHMARKS.md](BENCHMARKS.md). In short, this suits a few larger
purchases a day, not thousands of micropayments.

## Not supported
- Mainnet or real funds. Nothing here is audited.
- Classic `G…` accounts, OpenZeppelin account versions other than 0.8.0, tokens other than XLM and Circle's testnet USDC (tested on testnet, see [EVIDENCE 7.5](../EVIDENCE.md)).
- x402 schemes other than `exact`; agent payments through the public x402.org facilitator (fee ceiling).
- Direct payments from a smart account to a Fystack Cloud wallet.
- An npm package. Use the repository; the SDK's API may change between alphas.

## Stable and experimental
| Part | Status |
|---|---|
| Scanner, upgrade planner, USD allowance (v0.1.2) | Testnet beta |
| `agent.js`, `agent-session.js`, `x402.js`, MCP server, Fystack adapters | Experimental |

Who signs what: [AUTHORIZATION_MATRIX.md](AUTHORIZATION_MATRIX.md).

### Before a package could be published (checklist, nothing is published)
- [ ] Owner chooses the package name and confirms the npm account
- [ ] Public entry points fixed; `AgentSession` moved to a test entry point
- [ ] Types checked against a clean install (`npm pack`, then a TypeScript project outside this repository)
- [ ] Peer range for `@stellar/stellar-sdk` decided (16.4.1 is the tested version; 17 changed the XDR API)
- [ ] Licence notices, changelog and a security contact in the package
