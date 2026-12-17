#!/usr/bin/env bash
# Copies the exact browser modules the demo loads from the pinned packages in scripts/node_modules
# (npm ci --ignore-scripts) into web/vendor/, so web/ runs as a static site (local or GitHub Pages).
set -euo pipefail
cd "$(dirname "$0")/.."
NM=scripts/node_modules; V=web/vendor
rm -rf "$V" && mkdir -p "$V"
put() { mkdir -p "$(dirname "$V/$2")"; cp "$NM/$1" "$V/$2"; }
put @stellar/stellar-sdk/dist/stellar-sdk.min.js stellar-sdk/stellar-sdk.min.js
put @stellar/stellar-sdk/LICENSE stellar-sdk/LICENSE
for f in sha2.js _md.js utils.js _u64.js hmac.js LICENSE; do put @noble/hashes/$f noble-hashes/$f; done
for f in nist.js utils.js abstract/frost.js abstract/hash-to-curve.js abstract/oprf.js abstract/weierstrass.js abstract/curve.js abstract/fft.js abstract/modular.js abstract/der.js LICENSE; do put @noble/curves/$f noble-curves/$f; done
for f in ml-dsa.js _crystals.js utils.js LICENSE; do put @noble/post-quantum/$f noble-post-quantum/$f; done
PQ=@noble/post-quantum/node_modules/@noble
for f in utils.js sha3.js _u64.js LICENSE; do put $PQ/hashes/$f pq-deps/noble-hashes/$f; done
for f in utils.js abstract/fft.js abstract/modular.js LICENSE; do put $PQ/curves/$f pq-deps/noble-curves/$f; done
( cd "$NM" && echo "stellar-sdk $(node -p "require('./@stellar/stellar-sdk/package.json').version") · noble-hashes $(node -p "require('./@noble/hashes/package.json').version") · noble-curves $(node -p "require('./@noble/curves/package.json').version") · noble-post-quantum $(node -p "require('./@noble/post-quantum/package.json').version") · pq-deps hashes $(node -p "require('./$PQ/hashes/package.json').version") curves $(node -p "require('./$PQ/curves/package.json').version")" ) > "$V/VERSIONS.txt"
cat "$V/VERSIONS.txt"; du -sh "$V"
