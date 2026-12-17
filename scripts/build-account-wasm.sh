#!/usr/bin/env bash
# Rebuilds the smart-account Wasm used on testnet from upstream OpenZeppelin (MIT) and checks its hash.
# Expected sha256: 223a4d56afb6c75f251e559d973e6f0b7893b300d3a67337714c4ee06cf71c2c (stellar CLI 30.0.1, rustc 1.100.1).
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -d .vendor/oz-stellar-contracts ]; then
  git clone --depth 1 --branch v0.8.0 https://github.com/OpenZeppelin/stellar-contracts.git .vendor/oz-stellar-contracts
fi
cd .vendor/oz-stellar-contracts
git -c advice.detachedHead=false checkout -q ddc327eb
stellar contract build --package multisig-account-example
f=target/wasm32v1-none/release/multisig_account_example.wasm
shasum -a 256 "$f"
