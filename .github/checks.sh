#!/usr/bin/env bash
# Quick mechanical checks for Forge. CI runs this, then tests/e2e.cjs, on every PR:
#   bash .github/checks.sh
# BASE_REF (default origin/main) is what the cache bump is compared against.
cd "$(dirname "$0")/.." || exit 1
fail=0
bad() { echo "FAIL $*"; fail=1; }
ok() { echo "ok   $*"; }

# 1. The page is whole: one DOCTYPE, ends with </html>, manifest is valid JSON.
[ "$(grep -ci '<!DOCTYPE html>' index.html)" = 1 ] && tail -c 200 index.html | grep -q '</html>' \
  && ok "index.html is one whole page" || bad "index.html has a missing or doubled DOCTYPE, or no </html> at the end"
node -e 'JSON.parse(require("fs").readFileSync("manifest.webmanifest","utf8"))' 2>/dev/null \
  && ok "manifest.webmanifest is valid JSON" || bad "manifest.webmanifest is not valid JSON"

# 2. Every file in the offline shell exists, and CACHE moved if the list changed.
shell() { sed -n "s/^const SHELL = \[\(.*\)\];.*/\1/p"; }
cache() { sed -n "s/^const CACHE = '\(.*\)';.*/\1/p"; }
missing=$(shell < sw.js | tr ',' '\n' | tr -d "' " | grep -v '^\./$' | while read -r f; do [ -f "$f" ] || echo "$f"; done)
[ -n "$(shell < sw.js)" ] || bad "no const SHELL = [...] in sw.js"
[ -z "$missing" ] && ok "every file in sw.js SHELL exists" || bad "sw.js caches files that are missing: $(echo $missing)"
base=${BASE_REF:-origin/main}
if git rev-parse -q --verify "$base" >/dev/null; then
  if [ "$(git show "$base:sw.js" | shell)" != "$(shell < sw.js)" ] && [ "$(git show "$base:sw.js" | cache)" = "$(cache < sw.js)" ]
  then bad "SHELL changed but CACHE is still $(cache < sw.js); bump it"; else ok "cache version vs $base ($(cache < sw.js))"; fi
else ok "cache version not checked ($base not found)"; fi

# 3. The app only talks to GitHub and the three model APIs, and has no tracking.
hosts=$(grep -oE 'https://[a-z0-9.-]+\.[a-z]{2,}' index.html | sort -u \
  | grep -vxE 'https://(api\.github\.com|github\.com|api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis\.com|console\.anthropic\.com|platform\.openai\.com|aistudio\.google\.com|www\.w3\.org|forge\.cathalposhea\.workers\.dev)')
[ -z "$hosts" ] && ok "index.html only names GitHub and the model providers" || bad "index.html names another host (new network destination?): $(echo $hosts)"
if grep -qiE 'sendBeacon|google-analytics|googletagmanager|gtag\(|plausible|segment\.com' index.html sw.js
then bad "index.html or sw.js contains tracking/analytics"; else ok "no tracking or analytics"; fi

# 3b. The served site can only contact those same hosts, and serves only the app files.
want="'self' https://api.github.com https://api.anthropic.com https://api.openai.com https://generativelanguage.googleapis.com"
[ "$(grep -oE "connect-src [^;]+" _headers)" = "connect-src $want" ] \
  && ok "_headers limits connections to GitHub and the model providers" || bad "_headers connect-src is missing or names another host"
unserved=$(printf 'index.html\nsw.js\n%s\n' "$(shell < sw.js | tr ',' '\n' | tr -d "' " | grep -v '^\./$')" | while read -r f; do grep -qxF "!/$f" .assetsignore || echo "$f"; done)
[ -z "$unserved" ] && ok "every app file is served (.assetsignore)" || bad ".assetsignore leaves out: $(echo $unserved)"

# 4. No keys or exported settings committed (the repo and the site are public).
if git grep -qE 'sk-ant-[A-Za-z0-9_-]{20,}|sk-(proj-)?[A-Za-z0-9]{32,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|AIza[0-9A-Za-z_-]{35}' -- . ':!.github/checks.sh'
then bad "something that looks like an API key or GitHub token is committed"; else ok "no API keys or tokens committed"; fi
data=$(git ls-files | grep -iE '(^|/)\.env|forge.*settings.*\.(json|txt)$|backup.*\.json$')
[ -z "$data" ] && ok "no settings exports committed" || bad "possible exported settings committed: $(echo $data)"

[ $fail -eq 0 ] && echo "All checks passed." || echo "Some checks failed."
exit $fail
