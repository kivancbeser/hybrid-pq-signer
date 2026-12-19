# Integrations (experimental, testnet)

Fystack in detail, both use cases: [FYSTACK.md](FYSTACK.md). Gaian is **not** integrated: [feasibility note](../docs/v030/GAIAN_FEASIBILITY.md).

| Integration | What works | Evidence |
|---|---|---|
| [x402](../x402/README.md) | Agents buy data over HTTP 402 inside on-chain limits; a human approves anything above them | [x402/evidence.json](../x402/evidence.json) |
| [Fystack MPC engine (`mpcium`)](fystack-mpc/README.md) | An agent key split into three shares; two must cooperate for each payment | [fystack-mpc/evidence.json](fystack-mpc/evidence.json) |
| [Fystack Cloud sandbox](fystack-cloud/README.md) | A shop's x402 revenue is forwarded to a hosted Fystack MPC wallet; the API confirms the deposit and accepts a withdrawal request (completion pending). **Direct deposits from a smart account are not supported in our test** | [fystack-cloud/evidence.json](fystack-cloud/evidence.json) |
| [MCP server](../docs/v030/MCP.md) | Read-only tools for AI assistants | `node scripts/test-mcp.mjs` |

The two Fystack rows are independent: the first is open-source software we host, the second is Fystack's hosted API.

No partnership with or endorsement by Fystack, OpenZeppelin, Reflector or the x402 project is claimed.
