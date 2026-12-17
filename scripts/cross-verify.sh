#!/usr/bin/env bash
# Simulates verify() for the same noble-generated vectors on our verifier and on Manatee's deployed
# testnet verifier. Read-only: simulation only (--send=no), nothing is submitted.
# Usage: scripts/cross-verify.sh [OUR_VERIFIER_ID]
set -uo pipefail
cd "$(dirname "$0")/.."
OURS=${1:-$(stellar contract alias show pq-mldsa-verifier --network testnet)}
MANATEE=CANJ3PIMAOBUEIJRQN7FZ2MHUISKQH7PDXHU4L5HLRMK6HSUSFTB6J43   # spec/formats.md §12 @ e243f90
V=contracts/ml-dsa-verifier/test_vectors/mldsa.json
j(){ node -e "const v=require('./$V');console.log($1)"; }
MSG=$(j 'v.message')
call(){ # id key_data sig_data -> prints "true" or the error
  out=$(stellar contract invoke --id "$1" --source pq-deployer --network testnet --send=no -- verify --hash "$MSG" --key_data "$2" --sig_data "$3" 2>&1)
  if [ "$out" = "true" ]; then echo true; else echo "REJECT($(echo "$out" | grep -oE 'Error\(Contract, #[0-9]+\)|Error\([A-Za-z]+, [A-Za-z]+\)' | head -1))"; fi
}
printf '%-34s %-28s %-28s\n' case ours manatee
for s in ml_dsa_44 ml_dsa_65 ml_dsa_87; do
  KD=$(j "v.sets.$s.key_data"); PK=$(j "v.sets.$s.public_key")
  for c in valid empty_context; do
    SIG=$([ $c = valid ] && j "v.sets.$s.signature" || j "v.sets.$s.signature_empty_context")
    printf '%-34s %-28s %-28s\n' "$s/$c" "$(call $OURS $KD $PK$SIG)" "$(call $MANATEE $KD $PK$SIG)"
  done
done
KD=$(j 'v.sets.ml_dsa_44.key_data'); OPK=$(j 'v.sets.ml_dsa_44.other_public_key'); SIG=$(j 'v.sets.ml_dsa_44.signature')
printf '%-34s %-28s %-28s\n' "ml_dsa_44/swapped_public_key" "$(call $OURS $KD $OPK$SIG)" "$(call $MANATEE $KD $OPK$SIG)"
