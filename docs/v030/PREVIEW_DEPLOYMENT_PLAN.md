# Preview deployment plan for v0.3.0-alpha.1 (needs the maintainer's approval)

Goal: let reviewers open the experimental console without touching the stable site.

1. Check that `main` and production still serve the stable version.
2. Push only the branch `exp/v0.3.0`. **Do not open a pull request to `main`.** Vercel builds a preview for the branch.
3. Check on the preview: all tabs load, CSP header present, console scan of the example account works, no console errors
   except Vercel's own toolbar script, which our CSP blocks on purpose.
4. Create the tag `v0.3.0-alpha.1` on that branch and a GitHub **pre-release** with `--prerelease --latest=false`, so the
   stable release stays "Latest".
5. Check production hashes again.

**Access:** this project's Vercel previews ask for a Vercel login. Reviewers without access use the local build
(REVIEWER_QUICKSTART section 1). Opening a preview to everyone is a Vercel setting for the maintainer to decide.

**Passkeys** belong to one host. A passkey made on the preview does not work on the stable site, and the other way round.

**Rollback:** delete the branch, its preview deployments and the pre-release. Production is not involved. The testnet
contracts cannot be deleted and have no admin key; no stable account uses them.
