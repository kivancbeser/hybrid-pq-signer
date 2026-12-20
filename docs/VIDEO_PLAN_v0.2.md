# Video plan for v0.2.0 (nothing published)

The existing demo video (release `v0.1.0-hackathon`) shows the v0.1.x flow and stays as it is. v0.2.0 changes
what a viewer should understand, so a **short add-on clip (60–90 s)** is proposed rather than a re-shoot.

Record only from the real running app on testnet (the recorder in the media workspace, Playwright). No mocked
screens. Any Touch ID shot must be a real device run; otherwise label it "virtual authenticator".

| # | Scene | Screen | Narration (draft) |
|---|---|---|---|
| 1 | Two answers, not one | Scan & upgrade → deep scan of an upgraded account | "The scanner now gives two answers: are this account's own rules protected, and were outside token approvals checked? Because RPC history is only about a week, it says 'approvals not fully checked' and never claims more." |
| 2 | Quick vs deep | Quick scan (≈1 s), then deep scan with progress and Cancel | "A quick scan checks rules, code and policy in about a second. A deep scan also searches recent approvals." |
| 3 | Dual limits | Policy lines: shared USD left, XLM cap left, oracle age, band | "Version 2 adds a cap in tokens next to the dollar cap, so a wrong low price cannot drain more coins." |
| 4 | Preview | Authorization preview: 5 XLM → passkey alone; 25 XLM → passkey + ML-DSA | "Before you pay, the wallet shows which keys the chain will ask for." |
| 5 | USDC (only after real USDC transfers are verified) | USDC rule, shared budget | "USDC shares the same daily dollar limit. Until verified, it is labelled experimental." |
| 6 | Close | Testnet / unaudited banner | "Testnet only, unaudited. Small payments are convenience, not quantum protection." |

Prerequisites: the branch deployed to a preview URL (needs approval), the USDC funding for scene 5, and
the maintainer's review of the narration. Publishing the clip anywhere needs separate approval.


## Update 2026-12-18 (part 3)

Recorded (local only, not published): `~/hybrid-pq-signer-media/out/v020-addon.mp4` (74.9 s), read-only scans of
testnet accounts: quick/deep scan, two-part status, dual-limit lines, authorization preview, mixed v1 + v2 warning.

Next cut (after this RC is approved), only from footage of verified flows in the local build, keeping the
"virtual authenticator, not a device" badge on every frame:

| # | Scene | Source (verified by) |
|---|---|---|
| 1 | Policy version selector, v2 enabled on a new account (shared USD + XLM cap + USDC experimental rule) | web lifecycle A |
| 2 | Per-token caps and oracle health (age, band) on the dashboard | web lifecycle A |
| 3 | 2 XLM passkey only; 9 XLM inside the USD allowance but over the XLM cap → preview says ML-DSA; forced passkey-only refused #5114 | web lifecycle A |
| 4 | Limit change refused while the window holds spends ("waiting until …") | web lifecycle A |
| 5 | v1 account: migration blocked after a spend; a second v1 account migrates to v2 on the user's click | web lifecycle B, C |
| 6 | Upgrade of a passkey-only account directly to v2 (add → test → protect v2 → tighten) | web lifecycle D |
| 7 | Card: on-chain vs off-chain protections | SECURITY.md |

Not shown until verified: USDC transfers, rolling-window expiry (pending 2026-12-19 15:33 Malta), real Touch ID
on v2.
