# Integrations (experimental, testnet)

| Integration | What works | Evidence |
|---|---|---|
| [x402](../x402/README.md) | Agents buy data over HTTP 402 inside on-chain limits; a human approves anything above them | [x402/evidence.json](../x402/evidence.json) |
| [Fystack MPC engine (`mpcium`)](fystack-mpc/README.md) | An agent key split into three shares; two must cooperate for each payment | [fystack-mpc/evidence.json](fystack-mpc/evidence.json) |
| [Fystack Cloud sandbox](fystack-cloud/README.md) | Adapter that pays x402 revenue into a Fystack MPC wallet and requests payouts under Fystack's approval policy | Mock tests only. **Not yet run against the real sandbox** (needs an account) |
| [MCP server](../docs/v030/MCP.md) | Read-only tools for AI assistants | `node scripts/test-mcp.mjs` |

No partnership with or endorsement by Fystack, OpenZeppelin, Reflector or the x402 project is claimed.
