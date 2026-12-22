# Forge

Context for working on this project.

## What Forge is

A static, single-page web app (installable on a phone's home screen) that lets the owner work on his GitHub repos with Claude, ChatGPT or Gemini, from phone or laptop. Bring-your-own-keys. No backend: the browser calls GitHub and the model APIs directly.

## Files

- `index.html`: the whole app (HTML + CSS + one inline script, about 850 lines). No build step, no dependencies.
- `manifest.webmanifest`, `icon.svg`: lets the app be installed to the home screen.
- `sw.js`: network-first offline shell. Same-origin GETs only; API calls are never touched. Registered on https and localhost. Bump `CACHE` if the shell file list changes.
- `tests/e2e.cjs`: syntax check + Playwright tests with mocked GitHub/Anthropic (see Testing).
- `.github/checks.sh`: quick checks (page whole, offline shell files exist and `CACHE` bumped when `SHELL` changes, only GitHub and model-provider hosts named, no keys or tokens committed). CI (`.github/workflows/checks.yml`) runs it and `tests/e2e.cjs` on every PR.
- `wrangler.jsonc`, `.assetsignore`, `_headers`: Cloudflare hosting as static files. `.assetsignore` is an allowlist (add any new app file); `_headers` holds the Content-Security-Policy, whose `connect-src` must match the host list in `checks.sh`.
- `README.md`: user-facing setup (hosting, key creation, security notes).

## Status

- Lives in `coshea321/studious-fiesta`; served by the Cloudflare Worker `forge` at `https://forge.cathalposhea.workers.dev/`. The old GitHub Pages address shared its storage with other apps, so the first script in `index.html` erases Forge's data there and redirects; keep Pages on so that still works. An earlier, different app (RepoForge) was here; it was replaced, but its LCS diff and AES-GCM vault ideas were ported in.
- `tests/e2e.cjs` passes (agent flow at 390px and 1280px, files browser, passphrase vault, offline shell).
- **Not yet tested against the real APIs** (any provider), so the first real run is the actual test.

## Architecture (index.html script)

- **State `S`**: `cfg` (keys, a model per provider, an optional `fallback` model per provider, the default provider, the `approve` flag, optional `vault`), `chats`, `cur`, `busy`, `ctrl` (AbortController), `pending` (resolver for an open approval), `vk` (`{key: CryptoKey, salt, iter}` while unlocked), `locked`.
- **Persistence**: localStorage keys `forge.cfg`, `forge.chats`, `forge.cur`. `saveChats()` drops the oldest chats when storage is full. Keep these keys stable, or migrate them.
- **Passphrase vault** (optional): `cfg.vault = {v, iter, salt, iv, data}` is the AES-GCM encryption of `cfg.keys`, with the key from PBKDF2-SHA256 (600k iterations). With a vault, `saveCfg()` writes `keys` empty and keys live only in memory; any change to keys must call `seal()` before `saveCfg()`. `S.locked` blocks GitHub/model calls (`needUnlock()`) and opens the unlock sheet. "Copy settings" exports the vault, not plaintext, when one exists; importing a vault asks for its passphrase.
- **Chat object**: `{id, repo:'owner/name', base, direct, branch, prUrl, provider, title, msgs[], updated}`.
- **Message format** (the same for every provider; each adapter converts it):
  - `{role:'user', text}`
  - `{role:'assistant', by, model, text, calls:[{id,name,args}], raw?}`: `raw` holds Gemini's original response parts, so its thought signatures can be sent back.
  - `{role:'tool', results:[{id,name,content}]}`
  - `{role:'error', text, retry?}`: shown in the chat, never sent to the model. `retry` (overload errors) shows a Retry button while it is the last message; Retry drops the error and calls `run(c)` again.
  - `{role:'note', text}`: grey status line in the chat (e.g. the fallback switch), never sent to the model.
- **Providers `P`**: `anthropic`, `openai`, `gemini`, each with `key()`, `call(model, sys, msgs, signal)` → `{text, calls, raw?}`, and `models()`.
  - `post()` retries 408/429/5xx/529 up to 3 times (Retry-After, else Gemini's `retryDelay`, else 3s/8s/20s; capped at 60s), showing a status line; a daily quota 429 is not retried.
  - Anthropic: `/v1/messages`, header `anthropic-dangerous-direct-browser-access: true`, `max_tokens` 16000; consecutive same-role messages are merged.
  - OpenAI: Chat Completions with `tools`, sending a `system` message.
  - Gemini: `v1beta …:generateContent?key=`, `functionDeclarations`. Gemini `raw` parts are only replayed to the same model that produced them (thought signatures are model-specific); otherwise, and for tool calls that came from another provider, calls get `thoughtSignature: 'skip_thought_signature_validator'`, and tools with no parameters omit `parameters`.
- **Tools** (`TOOLS` schemas + `IMPL`): `get_tree`, `list_dir`, `read_file` (optional line range; output capped at 60k characters), `search_code` (GitHub code search, which only covers the default branch), `edit_file` (exact unique find/replace), `write_file`, `delete_file`, `create_pull_request`.
- **Branching**: an empty repo has no branch, so the new-chat sheet refuses it; `ensureBase()` repairs chats saved with a blank `base`. Reads come from `branch || base`. On the first write, `ensureBranch()` creates `forge/YYYYMMDD-HHMMSS` from base, unless `direct` mode is on, in which case commits go straight to base. Each write is one commit via the Contents API (PUT/DELETE with the file's sha).
- **Approval**: `approve(title, diffText)` returns a Promise and renders a card at the bottom of the chat. Stop/abort rejects it. `diff()` trims the common prefix/suffix, runs an LCS on the middle (falls back to all-deleted/all-added above 4M cells), and emits `@@ line N @@` hunks with 3 lines of context, capped at 800 lines. Lines are prefixed `'  '`, `'- '`, `'+ '`.
- **Files sheet**: read-only browser of `readRef(c)`: one recursive tree fetch cached in `fileTree` (cleared after every write and on ↻), directory view with breadcrumbs, path filter, a viewer with line numbers (first 400 KB), "Mention" (adds `@path` to the composer) and a GitHub link.
- **Agent loop `run(c)`**: up to `MAX_STEPS` = 30 steps of model call → tools run one after another → results appended. If a call still fails with a retryable status after `post()`'s retries and `cfg.fallback[provider]` is set, it adds a note and switches to the fallback for the rest of that run. Stop adds "Cancelled by user" results so the conversation stays valid.
- **Rendering**: `render()` rebuilds the chat on each update, re-attaching any open approval card. `md()` is a tiny markdown renderer that escapes everything first. The tool-result shown under each call is cut at 4000 characters.
- **System prompt**: `sysPrompt(c)` tells the model it can't run code, should read before editing, and should keep replies short because the user is often on a phone.

## Known limitations / ideas

1. No streaming: replies appear only once each step finishes.
2. (done) Offline shell via `sw.js`.
3. Chats live on one device only. Possible sync: a private gist or a file in a repo.
4. Can't run code. Could trigger or read GitHub Actions runs (`workflow_dispatch`, check runs) so the model can see CI results.
5. Each write is a separate commit. Could batch changes into one commit through the Git Data API (tree + commit + ref update).
6. Code search only covers the default branch. Could fall back to grepping files on the working branch.
7. Default model names (`claude-sonnet-5-5`, `gpt-5`, `gemini-3.1-pro-preview`) are unverified for OpenAI and Gemini. The Settings "Load" button fetches the real lists, and a "model not found" error points the user there.
8. (done) LCS diff.
9. (done) Optional passphrase encryption.
10. (done) Inline settings error (`#setErr`).

## Testing

- `node tests/e2e.cjs` (add `SHOTS=<dir>` to save screenshots). It syntax-checks the inline script and `sw.js`, serves the repo on `localhost`, mocks `api.github.com` and `api.anthropic.com` with `page.route` (with CORS headers), seeds localStorage, and covers: agent flow → approval → branch + PUT at 390px and 1280px; files sheet; passphrase vault; model-list error; fallback model and Retry on overload (503); offline reload with the service worker; the live Content-Security-Policy (applied to every test); the old address's erase and redirect; an empty repo and a chat with a blank base.
- Extend the tests when adding features. OpenAI and Gemini adapters have no mocked test yet.

## Rules

- Keys never leave the browser except to the provider they belong to. Never add a backend, proxy, analytics or third-party script; a new network destination needs the owner's go-ahead (and an entry in `checks.sh`'s host list).
- Never commit API keys, tokens or exported settings: the repo and the site are public.
- Confirm the design of anything non-trivial before building it, then build the confirmed scope: no wider, no narrower.
- Check UI changes at phone width (390px) as well as desktop.

## Changes and pull requests

- Never push to `main`. Every change goes through a PR into `main`; after a PR is merged, restart the working branch from `origin/main` before new work. One PR per change.
- `/release` (`.claude/skills/release/SKILL.md`) runs the cache → checks → docs → commit → push → PR tail.
- PR bodies follow `.github/pull_request_template.md` (the API doesn't apply it): the live app link first, then plain-English boxes for what to check after merging.
- Merging is the release: Cloudflare redeploys from `main`.

## Owner preferences

Minimal communication style. Take initiative structuring things. Likes single-file PWAs (his Hearth app is built the same way). Is in Ireland (Europe/Dublin time zone).

## Suggested next steps

1. Real-API smoke test with each provider on a throwaway repo.
2. Fix whatever breaks, then: streaming (#1), CI visibility (#4), batched commits (#5), branch-aware search fallback (#6).
