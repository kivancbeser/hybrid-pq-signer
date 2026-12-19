#!/bin/sh
# Generates the local cluster's identities with Fystack's own mpcium-cli image. Idempotent; nothing leaves this computer.
set -eu
cd "$(dirname "$0")"; umask 077
CLI=docker.io/fystacklabs/mpcium-cli:0.3.5
[ -f .state/config.yaml ] && { echo "already set up (.state/)"; exit 0; }
mkdir -p .state
cli() { d="$1"; shift; docker run --rm --network none --user "$(id -u):$(id -g)" -e USER=nonroot -v "$d:/data" -w /data "$CLI" "$@"; }
docker pull -q "$CLI"
cli "$PWD/.state" generate-peers -n 3 -o peers.json
for i in 0 1 2; do mkdir -p ".state/node$i/identity"; cp .state/peers.json ".state/node$i/"; cli "$PWD/.state/node$i" generate-identity --node "node$i"; done
for i in 0 1 2; do for j in 0 1 2; do [ $i = $j ] || cp ".state/node$i/identity/node${i}_identity.json" ".state/node$j/identity/"; done; done
cli "$PWD/.state" generate-initiator
PUB=$(sed -n 's/.*"public_key": *"\([0-9a-f]*\)".*/\1/p' .state/event_initiator.identity.json)
[ -n "$PUB" ] || { echo "no initiator key"; exit 1; }
cat > .state/config.yaml <<C
nats: { url: "nats://nats:4222" }
consul: { address: "consul:8500" }
mpc_threshold: 1   # tss threshold t: t+1 = 2 of the 3 nodes must cooperate
environment: development
badger_password: "$(openssl rand -hex 16)"
event_initiator_algorithm: "ed25519"
event_initiator_pubkey: "$PUB"
chain_code: "$(openssl rand -hex 32)"
db_path: "/app/db"
backup_enabled: false
max_concurrent_keygen: 2
max_concurrent_signing: 10
healthcheck: { enabled: true, address: "0.0.0.0:8080" }
C
echo "ready: docker compose up -d"
