---
name: release
description: >
  Run Forge's release sequence: cache version if needed, checks and browser
  tests, docs, commit, push, and open the pull request. Use only when
  explicitly invoked.
disable-model-invocation: true
---

# Release

Release the change currently in the working tree. If the invoking message has
a summary after `/release`, use it; otherwise derive one from the diff.

Run these steps in order. Stop at the first failure and report it; don't commit.

1. **Base.** `git fetch origin main`. If this branch's previous PR is merged
   and the branch isn't based on the latest `origin/main`, stop: the branch
   must be restarted from `origin/main` first (CLAUDE.md).
2. **Cache version.** If `SHELL` in `sw.js` changed and this PR hasn't bumped
   yet, bump `CACHE` once (`forge-shell-vN` → `vN+1`). Page-only changes need
   no bump: the service worker is network-first.
3. **Checks.** `bash .github/checks.sh` and `node tests/e2e.cjs` must both exit 0.
   A new feature comes with a test in `tests/e2e.cjs` (CLAUDE.md § Testing).
   Read the diff for keys, tokens or exported settings.
4. **Docs.** Update `CLAUDE.md` (architecture, known limitations, status) and
   `README.md` (anything the user sets up or sees) when the change affects them.
5. **Commit** with a short summary message.
6. **Push** with `git push -u origin <branch>`; on network errors retry up to
   4 times (2s/4s/8s/16s). Never push to `main`.
7. **PR.** Open it straight away (or update the open one), base `main`. The API
   doesn't apply `.github/pull_request_template.md`, so fill it in section by section:
   - The **Live app** link on the first line, unchanged (there is no test link).
   - **What changed / Why** in plain English.
   - **After you merge:** copy the "Always check" boxes unchanged, then write
     2–4 "Check for this change" boxes naming the screen, the tap and the result.
   - **Checks:** the result of both commands, tests added or changed, and the
     new `CACHE` if it changed.
