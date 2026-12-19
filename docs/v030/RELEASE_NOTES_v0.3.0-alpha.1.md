# v0.3.0-alpha.1 (experimental pre-release)

**Testnet only. Not audited. Not part of the stable app.** The stable line is `main`; this branch is not merged into it.

## What you can try
An owner lets a software agent pay from their Stellar smart account, within rules the chain enforces.
- **Per-agent limits:** per payment, per 24 h (USD and units), recipients, tokens and an expiry date.
- **Shared limit:** all agents of an account also share one 24 h budget.
- **Human approval:** anything outside the limits needs the owner's passkey and ML-DSA key.
- **Emergency stop:** the passkey alone can suspend all agents or revoke one. Resuming needs ML-DSA too.
- **Security Console** (read-only) and a **local MCP server** (read-only, holds no keys).

Start with [REVIEWER_QUICKSTART.md](REVIEWER_QUICKSTART.md).

## Contracts (testnet)
| Contract | Address | Wasm SHA-256 |
|---|---|---|
| agent-policy v6 | `CCVIARDN7RA7IUEIQOZLEYPYDZC4RVXCRXNMI7KL2M2YULSQOCX2NKXF` | `dd583e84a304a80b0c2296d685f57fdbc0f0a9e815f39627e0ce53da710a49f9` |
| agent-brake | `CC772AEVOPQUJYL7KWT5RFF24BRTMCLIR47DKRXMUERP6MUMDBHOCM4Y` | see `deployments/testnet-v030-exp.json` |

## Testnet evidence
- Recorded run of 2026-12-19 shown in the console: 40 of 40 steps as expected ([report](e2e-agent-testnet-2026-12-19T004928.json)).
- Second run the same day from a clean clone with throwaway keys and a new account: 40 of 40
  ([report](e2e-agent-testnet-2026-12-19T103713.json)). It ran on the maintainer's computer, so it is not an independent check.
- Refused payments are refused by a signed simulation unless the report says `failed-on-chain`.

## Verify it yourself
```bash
git clone --branch v0.3.0-alpha.1 https://github.com/kivancbeser/hybrid-pq-signer && cd hybrid-pq-signer
(cd scripts && npm ci --ignore-scripts) && (cd sdk && npm ci --ignore-scripts)
(cd contracts/agent-policy && stellar contract build) && (cd contracts/agent-brake && stellar contract build)
node scripts/verify.mjs --testnet-read
```
Needs Node 22, Rust with `wasm32v1-none` and stellar-cli 30.0.1. This runs all tests, compares the built Wasm with the deployed
Wasm and re-reads the recorded transactions. Your own testnet run: [REVIEWER_QUICKSTART.md](REVIEWER_QUICKSTART.md), section 5.

## MCP server for an AI assistant
Local, read-only, testnet. It holds no keys and cannot sign or send. For Claude Code:
```bash
claude mcp add hybrid-pq-signer -e HPQ_READ_SOURCE=GDZDQR3Q2BORVFMMROYK7GGN4CJUPU6XNNL7PY2777DS5ONPNG5GFV5J -- node "$PWD/sdk/mcp/server.mjs"
```
`HPQ_READ_SOURCE` is any existing testnet account; it is only read. Claude Desktop setup: [MCP.md](MCP.md).

## Known limits
- **Administrator mistakes:** an agent key added to another rule under a different verifier, or as a G-address signer, has no
  agent limits there. The scanner flags it; the contract cannot prevent it.
- Agent payments within limits are not post-quantum protected.
- Prices come from Reflector and are trusted within a band.
- At most 4 agents per account and 16 payments per agent in 24 h.
- Automated runs use a software passkey, not Touch ID.
- USDC is experimental: no funded USDC payment has been verified.
- Reviews were AI-assisted; none is a professional audit.
