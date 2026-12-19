# Payment states in the Playground

A payment counts as paid only when the ledger proves it. The decision center, the owner's list, the receipt and the downloaded report use the same record.

| Shown as | Meaning | Can it be sent again? |
|---|---|---|
| Waiting for approval | Prepared, the owner has not signed. Nothing was sent | Not sent yet |
| Refused by the contract | Refused in simulation. Nothing was submitted, no fee | Yes |
| Submitted, waiting for Stellar | Signed and sent | No, wait |
| Sent, outcome not known yet | No answer within the waiting time, or the connection failed after sending | Check the outcome first |
| Confirmed on-chain | Our own transaction succeeded | – |
| Paid and delivered | x402: the ledger shows exactly the agreed transfer: payer, payee, asset and amount | – |
| Payment not verified | x402: signed, but there is no proof of the agreed transfer | Check the outcome first |
| Failed on-chain | Our own transaction was included and failed. Only the network fee was paid | Yes |
| Expired without confirmation | Its time limit passed and the ledger history proves it was never included | Yes |

## Two kinds of "unknown"
- **Our own transaction.** We made the hash, so the ledger's status for it decides: success, failure or expired.
- **An x402 receipt.** The shop names the hash. A successful transaction with that hash can be somebody else's. "Check the outcome" therefore runs `verifyReceipt`
  again with the terms agreed before signing (asset, payee, amount) and the account as payer. Only that makes it "Confirmed". A failed or missing transaction
  proves nothing about the signed payment, so it stays open. A hash that already belongs to another entry in the list is not accepted as a second payment.

## What the page does with open payments
- It writes the entry before the answer is known, so a reload does not lose it.
- It sends nothing again by itself. An owner request with an open payment has no approve button. Starting the same payment again asks first.
- Open payments are not counted in the totals and the receipt is titled "Payment record".

## Limits
- This is a safeguard in this browser tab, not a guarantee against paying twice. Another tab or program is not covered.
- If the connection is lost before the shop names a transaction, the page cannot find it by itself. It links to the account on an explorer.
- RPC history is short (days). Older payments may have to be looked up on an explorer.

Code: [`web/reconcile.js`](../../web/reconcile.js). Tests: `scripts/test-ui.mjs` (offline) and `sdk/test/web-open-payments.mjs` (testnet, opt-in).
