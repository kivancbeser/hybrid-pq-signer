# v0.3.0-alpha.6 (experimental pre-release)

**Stellar testnet only. Not audited. Not for real funds or mainnet.** The contracts did not change: the demo still uses agent-policy v7. The stable version is still v0.1.2 on `main`.

**Live demo:** https://hybrid-pq-signer-experimental.vercel.app/ (no login) · **[Judge tour, 90 seconds](https://hybrid-pq-signer-experimental.vercel.app/#judge)** ·
**[Video, 2:26](https://hybrid-pq-signer-experimental.vercel.app/watch.html)** · **[Judge guide](https://github.com/kivancbeser/hybrid-pq-signer/blob/v0.3.0-alpha.6/docs/JUDGE_GUIDE.md)** · **[Developer quick start](https://github.com/kivancbeser/hybrid-pq-signer/blob/v0.3.0-alpha.6/docs/v030/DEVELOPER_QUICKSTART.md)**

## New
- **A redesigned web app** for desktop and mobile, with the same technology and the same security headers.
- **Payment preview.** Change the agent, amount and recipient on the first page and see which rule would stop the payment. It is a simulation and sends nothing.
- **Judge tour.** Eight short steps built from recorded testnet payments.
- **Receipts.** Who asked, who authorized it, whether money moved, the fee and the transaction. Copy or download as text.
- **Verified on Stellar.** A list of recorded payments whose amounts were compared with the ledger.
- **Developers page.** Runnable SDK examples and the measured fees of v7 and v8 side by side.
- **Account upgrade page.** Before and after of a real upgrade: same address, no balance migration required.
- **New video** with English captions.

## Safer handling of unconfirmed payments
A payment without proof on the ledger is never shown as paid.
- A payment whose confirmation did not arrive is shown as "outcome not known yet", not as failed. alpha.5 showed it as failed or as an error.
- An x402 purchase counts as paid only when the ledger shows the agreed payer, payee, asset and amount. A successful transaction named by the shop is not enough, also when you check again later.
- An owner request with an open payment cannot be approved again, a repeated agent payment asks first, and a reload keeps the open entry. Nothing is sent again by itself.

This is a safeguard in the browser tab, not a guarantee against paying twice. Details: [payment states](https://github.com/kivancbeser/hybrid-pq-signer/blob/v0.3.0-alpha.6/docs/v030/PAYMENT_STATES.md).

## For developers
- No change in the SDK's functions or in the contracts. New documentation: payment states, a shorter README, and the [account security reference](https://github.com/kivancbeser/hybrid-pq-signer/blob/v0.3.0-alpha.6/docs/ACCOUNT_SECURITY.md).
- New tests: payment state transitions (offline), navigation with real mouse, touch and keyboard input, and unconfirmed payments on testnet.

## Still open
- **Fystack withdrawal: requested, approval pending, not completed.**
- **No independent security audit.** Reviews so far were AI-assisted.
- Real Touch ID was used with v0.1.1. v0.3 was tested with software keys and a virtual authenticator. Not tested in Safari or Firefox, or on a physical phone.
- Agent payments inside their limits are signed with a classical key and are not post-quantum protected.
- v8 is a benchmark experiment on a separate address: later payments cost about 97% less (median, 33 per version), adding an agent costs more.
- The real AI model run is one recorded run with a scripted owner. There are no users or customers yet.

## Transactions in the video (testnet, software keys, clicked by the recording script)
Agent buys prices for 1.5 XLM: [`8093b396…`](https://stellar.expert/explorer/testnet/tx/8093b39647f9ebf2032621670ea8ce1df52bb8ffa7f926c71b8449e71ad242d3) ·
owner approves 6 XLM with both keys: [`50947ea2…`](https://stellar.expert/explorer/testnet/tx/50947ea2fb5fd1c354e7f3b1915e7fdebfa79b8d12e678ec7af3d582ea9167de)

## Contracts (testnet, unchanged)
agent-policy v7 `CD775F3BRGMWAILJBRPFEDF4ZFXKJZOAHQ5EFZS7VFFO3KEQXYZTOPML` · agent-brake `CC772AEVOPQUJYL7KWT5RFF24BRTMCLIR47DKRXMUERP6MUMDBHOCM4Y`
Experiment only: agent-policy v8 `CDZ4AGRYPHIW2TQ766I5JRYM75CP7HXCSY57ZX2OEXMHCIYMQD6DFBBN`
