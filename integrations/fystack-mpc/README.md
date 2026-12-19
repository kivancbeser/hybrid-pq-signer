# Threshold agent keys with Fystack's mpcium

An AI agent's payment key is the thing most likely to leak. Here it never exists in one place: Fystack's open-source
MPC engine [mpcium](https://github.com/fystack/mpcium) (Apache-2.0) generates it in three shares, and **two of three
nodes** must cooperate for every signature. The result is a normal Ed25519 signature, so `agent-policy` verifies it on
Stellar **without any contract change**.

Two independent layers:
- **MPC** protects the key: one stolen share signs nothing.
- **agent-policy** limits the key: even a fully compromised cluster can only pay allowed recipients, inside the budget, until the owner revokes it.

The owner keeps passkey + ML-DSA for everything above the limits. MPC Ed25519 is *not* post-quantum; the limits are what bounds that risk.

## Run it (testnet, no account, no API key)
Needs Docker and Node 22.
```bash
sh setup.sh && docker compose up -d
npm ci --ignore-scripts
(cd ../../sdk && npm ci --ignore-scripts) && (cd ../../x402 && npm ci --ignore-scripts)
node demo.mjs
```
Remove it with `docker compose down -v && rm -rf .state`.

## What the recorded run shows ([evidence.json](evidence.json))
| Step | Result |
|---|---|
| Agent pays an allowed shop with a threshold signature | confirmed on testnet |
| Unlisted recipient / above the cap | refused by the contract (`RecipientNotAllowed`, `PerTxUnitLimitExceeded`) |
| One node stopped | still signs, after the cluster notices (tens of seconds) |
| Two nodes stopped | no signature |
| Owner revokes the agent | the cluster can still sign; the chain refuses |

## Limits
- All three nodes run on one computer. That shows the protocol, not the security of separate operators.
- Development settings: no TLS, dev Consul, unencrypted identities in `.state/` (git-ignored).
- mpcium reads the message as an integer, so a digest starting with a zero byte would be signed wrongly. `mpc-agent.mjs` refuses those and retries with a new nonce, and it verifies every signature before use.
- **Fystack Cloud cannot do this today:** its Web3 Sign product documents EVM and Tron only (docs read 2026-12-19).
