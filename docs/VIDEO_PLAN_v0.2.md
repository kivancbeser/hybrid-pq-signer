# Video plan for v0.2.0 (draft, nothing recorded or published)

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
