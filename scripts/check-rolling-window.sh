#!/bin/sh
# Rolling-window verification (testnet). Safe to run any time: before the eligibility time it changes nothing.
#   sh scripts/check-rolling-window.sh
cd "$(dirname "$0")/../sdk" || exit 1
node test/v2-rolling-window.mjs status
node test/v2-rolling-window.mjs verify; a=$?
echo "--- read-only follow-up of the earlier v2-testnet run (account A)"
node test/v2-rolling-check.mjs ../docs/v2-testnet-2026-12-18.json; b=$?
[ $a -eq 0 ] && [ $b -eq 0 ]
