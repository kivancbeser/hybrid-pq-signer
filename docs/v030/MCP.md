# Local MCP server (EXPERIMENTAL, v0.3.0)

`sdk/mcp/server.mjs` is a small MCP server that an AI assistant can run on your machine.

- **Transport:** stdio, JSON-RPC 2.0, one message per line.
- **Dependencies:** none beyond the SDK. The MCP SDK package is not installed; the protocol subset is implemented directly.

## What it can and cannot do

| Tool | Kind | Notes |
|---|---|---|
| `get_oracle_health` | on-chain read | Reflector testnet price and its age |
| `inspect_account_security` | on-chain read | Rule-by-rule scan. Quick mode does not assess approvals, so "protected" is never reported |
| `inspect_agent_permissions` | on-chain read | agent-policy limits, recipients, tokens, expiry, revoke and suspend state, pool |
| `get_remaining_budget` | on-chain read | Agent and pool USD budget left in the rolling 24 h, and how many more payments can be recorded |
| `simulate_payment` | simulation on live state | Returns allow, needs-human or reject, with each check, from the contract's current counters. The chain decides again when the payment is signed |
| `evaluate_x402_payment` | simulation on live state | Reads the `PAYMENT-REQUIRED` header of an HTTP 402 answer and checks price, asset and payee against one agent's limits. Fetches no URL, pays nothing |
| `explain_authorization` | static | Which signatures each action needs and what enforces it |
| `prepare_payment_request` | unsigned description | One exact transfer plus the authorization it needs. For an escalation, a human approval preview bound to that call only |

The server:

- **holds no keys** and has no signing or submit tool;
- **runs on testnet only**;
- **validates inputs.** Addresses are checked by StrKey; muxed `M…` addresses are refused. Amounts must be decimal strings with at most 7 decimals. Unknown arguments are refused, and so are requests over 64 KB.

An agent that should actually pay uses its own delegated key, and agent-policy on-chain enforces the limits. Nothing in this server can widen those limits.

## Run the tests

```bash
node scripts/test-mcp.mjs     # offline: protocol, tool list, input validation
node sdk/examples/agent-mcp-deterministic.mjs …   # live read-only run over the real MCP protocol (testnet)
```

## Claude Desktop (manual, optional)

This repository does **not** change your Claude configuration.

To try the server, add this entry yourself under `mcpServers` in Claude Desktop's `claude_desktop_config.json`, then restart Claude Desktop:

```json
{
  "mcpServers": {
    "hybrid-pq-signer": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/hybrid-pq-signer/sdk/mcp/server.mjs"],
      "env": { "HPQ_READ_SOURCE": "G...any existing testnet account (read-only source)" }
    }
  }
}
```

Run `npm ci` in `sdk/` first. Remove the entry to uninstall.

## Claude Code (manual, optional)

Nothing is changed for you. To add it yourself for one project (stored in that project's `.mcp.json`, local scope by default):

```bash
claude mcp add hybrid-pq-signer -e HPQ_READ_SOURCE=G...any-testnet-account -- node /ABSOLUTE/PATH/TO/hybrid-pq-signer/sdk/mcp/server.mjs
```

Remove it with `claude mcp remove hybrid-pq-signer`.

## Deterministic agent example (no LLM, no API key)

```bash
node sdk/examples/agent-mcp-deterministic.mjs <smart-account C…> <agent-rule-id> <allowed-recipient G…>
```

A fixed script plays the agent: it reads its permissions and budget over MCP, then classifies three purchase
intents. Each is one of: **pay** with its own key, **ask a human** (passkey + ML-DSA, with the exact approval
text), or **refuse**. It prints unsigned calls only. The recorded run is in `docs/v030/mcp-deterministic-run.txt`.

## A complete agent: reasoning, checking, paying, approval

```bash
E2E_TESTNET_WRITE=1 node x402/research-agent.mjs --approve
```

A research agent receives three paid offers. Each role is a separate piece: the planner reasons, this MCP server checks, the agent process signs, the
contract decides, the owner approves. The planner never sees a key. Recorded run with the **fixed script** as planner (no AI):
[research-agent-script.json](research-agent-script.json).

With a **real Claude client** as planner (needs Claude Code and your own account; it gets one read-only tool and nothing else):

```bash
E2E_TESTNET_WRITE=1 node x402/research-agent.mjs --planner claude --approve --out docs/v030/research-agent-claude.json
```

**Status: the Claude version is implemented, but no successful run is recorded yet.**

## Paying over x402

The MCP server only evaluates. The process that holds the agent's key pays with `payX402()` from the SDK: see [x402/README.md](../../x402/README.md). The owner's keys stay outside both.

## Proposals (not implemented)

- **Stellar AI Agent Kit / other agent frameworks.** The same split applies: the framework holds only the agent key, and policy limits stay on-chain. Not tested.
