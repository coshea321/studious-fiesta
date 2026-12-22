🔨 **Live app:** https://forge.cathalposhea.workers.dev/

<!-- Cloudflare may post a preview link on the PR. It has its own empty storage,
     and Forge needs your real keys and repos, so keep keys out of it: CI runs the mocked browser tests, and you
     try the change on the live app after merging. Settings and chats are kept. -->

## What changed

<!-- Plain-English bullets. -->

## Why

<!-- The request or the bug that prompted it. -->

## After you merge

It can take a minute or two for Cloudflare to show the new version. Pull down to
reload (or reopen the installed app twice).

**Always check (1 minute), on a throwaway repo:**

- [ ] Forge opens: no blank screen, and your chats are still listed
- [ ] A short request ("list the files") gets a reply from the model
- [ ] An edit shows the approval card with a diff; Approve makes a commit on a `forge/…` branch

**Check for this change:**

<!-- 2-4 tick-box steps aimed at what this PR actually changed: which screen,
     what to tap, what should happen. If nothing visible changed, say so in one
     line. Delete this comment. -->

- [ ]
- [ ]

## Checks

<!-- The output of bash .github/checks.sh and node tests/e2e.cjs (the final
     line is enough when all passed), and CACHE if it changed. Say which tests
     were added or changed, and why. -->

<!-- Keep it to what's needed to review and merge: what changed, why, what to
     tap. No filler sections and no recap of what the diff already shows. -->
