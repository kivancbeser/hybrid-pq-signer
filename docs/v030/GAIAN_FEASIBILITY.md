# Gaian: feasibility note (nothing is integrated)

Source: the public repository [gaian-stellar-integration](https://github.com/Gaian-Network/gaian-stellar-integration) (last push 2026-12-18), README read on
2026-12-19. The code was not reviewed, no account was created and nothing was run. The repository shows no licence, so no code may be copied.

**What it does:** a buyer pays USDC (or XLM swapped to USDC) on Stellar, and Gaian pays a local bill, such as a QR payment in Southeast Asia.

| Requirement | Gaian, according to its README | A smart account with agent limits |
|---|---|---|
| Form of payment | A classic payment or path payment, read through Horizon | Can only pay through a contract call |
| Order matching | A **text memo**: the last 12 characters of the order id | The same gap as with Fystack: our payment is a contract call without that memo |
| Payer | Must be the order's payer address | Would be a contract address (`C…`) |
| Receiver | One shared deposit account | Fits the recipient list |
| Asset | USDC arrives | USDC in our tests is not funded |
| Order status | Signed webhooks with an idempotency key, or polling | Fits our reconciliation design |

**Conclusion:** direct payment from the smart account does not fit the documented checks. A settlement account, as in our Fystack flow, could work: the
agent pays the operator's account inside its limits, then that account pays the Gaian order with the memo. This is a design, not a test.

**One gap to solve first:** the agent's contract limits see only the settlement account, not the final Gaian order. The operator must bind each forwarded
payment to one approved order, or the recipient limit loses its meaning.

**Open questions for Gaian:** Is there a sandbox without identity checks and real payouts? Is USDC on testnet supported? Are contract payers planned? What licence applies?
