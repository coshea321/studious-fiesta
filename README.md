# Forge

A small web app for working on your GitHub repos with Claude, ChatGPT or Gemini, from phone or laptop. Static files only: no server, keys stay in your browser.

## What it does

- Pick a repo and base branch, then chat. Switch model provider mid-chat.
- Optional fallback model per provider (⚙): used automatically when the main model is overloaded. An overload error has a Retry button.
- The model can list, read and search files, edit/create/delete files (each is a commit), and open a pull request.
- By default changes go on a new `forge/<date-time>` branch, and you approve every commit after seeing a diff.
- It can't run code or tests. Test from the PR (or add GitHub Actions CI to your repo).

- The folder button shows the files on the chat's branch (read-only). **Mention** adds `@path` to your message.

## Host it on GitHub Pages

1. Repo → Settings → Pages → Source: *Deploy from a branch*, branch `main`, folder `/ (root)`. (Private repos need a plan that allows private Pages; otherwise make the repo public, since it holds no secrets.)
2. Open `https://coshea321.github.io/studious-fiesta/` on laptop and phone.
3. Phone: browser menu → *Add to Home screen* / *Install app*. After the first load it opens offline too (chats and settings are local; the model and GitHub still need a connection).

You can also serve the files from any static web server. Opening `index.html` directly from disk works, but without the offline shell.

## Tests

`node tests/e2e.cjs` runs a syntax check and browser tests against mocked APIs (needs Node and Playwright with Chromium).

## Keys

- **GitHub**: fine-grained personal access token → Repository access: the repos you want → Permissions: *Contents* read/write, *Pull requests* read/write (Metadata read is added automatically).
- **Anthropic**: console.anthropic.com → API keys.
- **OpenAI**: platform.openai.com → API keys.
- **Gemini**: aistudio.google.com → Get API key.

API usage is billed per token by each provider; this is separate from a Claude Pro / ChatGPT Plus / Gemini subscription.

Optional: set a **passphrase** in Settings to store the keys encrypted (AES-GCM). You then enter it each time you open Forge; if you forget it, tap *Forget keys* and enter them again.

Set up keys on one device, tap **Copy settings**, send the text to your other device securely (e.g. as a KeePass note), and use **Paste settings** there. With a passphrase set, the copied text holds the keys encrypted and the other device asks for the passphrase. Chats are stored per device.

## Security notes

- Keys live in this browser's localStorage, encrypted if you set a passphrase. Without one, anyone with access to the unlocked device and browser can read them. Either way, scope the GitHub token to only the repos you need and set an expiry.
- Calls go directly from your browser to api.github.com, api.anthropic.com, api.openai.com and generativelanguage.googleapis.com.
