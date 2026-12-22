// End-to-end tests for Forge with mocked GitHub and Anthropic APIs.
// Run: node tests/e2e.cjs            (needs Playwright + Chromium installed)
//      SHOTS=dir node tests/e2e.cjs  (also saves screenshots to dir)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const SHOTS = process.env.SHOTS;
const REPO = 'me/demo';
const APP_JS = "const a = 1;\nconst b = 2;\nfunction hello() {\n  return 'hi';\n}\nconsole.log(hello());\n";
const FILES = { 'README.md': '# Demo\n', 'src/app.js': APP_JS, 'src/util/math.js': 'export const add = (x, y) => x + y;\n' };

// The live site's policy, so every test also proves the app works under it.
const CSP = fs.readFileSync(path.join(ROOT, '_headers'), 'utf8').match(/Content-Security-Policy: (.+)/)[1];

let failures = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) failures++; };

// ---- syntax check of the inline script ----
function syntaxCheck() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const js = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
  const tmp = path.join(require('os').tmpdir(), `forge-check-${process.pid}.js`);
  fs.writeFileSync(tmp, js);
  try { execFileSync(process.execPath, ['--check', tmp]); ok(true, 'inline script parses'); }
  catch (e) { ok(false, 'inline script parses: ' + e.stderr); }
  finally { fs.unlinkSync(tmp); }
  execFileSync(process.execPath, ['--check', path.join(ROOT, 'sw.js')]); ok(true, 'sw.js parses');
}

// ---- static server for the app ----
function serve() {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/') p = '/index.html';
    const f = path.join(ROOT, path.normalize(p));
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'content-security-policy': CSP });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise(r => srv.listen(0, 'localhost', () => r(srv)));
}

// ---- API mocks ----
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
function mockApis(page, log, anthropicReplies) {
  const json = (route, body, status = 200) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return page.route(/^https:\/\/(api\.github\.com|api\.anthropic\.com)\//, async route => {
    const req = route.request(), url = new URL(req.url()), m = req.method();
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    log.push({ m, url: url.pathname + url.search, body });
    if (url.host === 'api.anthropic.com') {
      if (url.pathname === '/v1/models') return req.headers()['x-api-key'] === 'sk-ant-models'
        ? json(route, { data: [{ id: 'claude-a' }, { id: 'claude-b' }, { id: 'claude-c' }] })
        : json(route, { error: { message: 'invalid x-api-key' } }, 401);
      const next = anthropicReplies.shift() || { content: [{ type: 'text', text: 'No more replies' }] };
      if (next.status) return route.fulfill({ status: next.status, headers: { ...CORS, 'content-type': 'application/json', 'retry-after': '0', 'access-control-expose-headers': 'retry-after' }, body: JSON.stringify({ error: { message: 'Overloaded' } }) });
      return json(route, next);
    }
    const p = url.pathname;
    if (p === '/user/repos') return json(route, [{ full_name: REPO, private: true, default_branch: 'main', description: 'Demo' }, { full_name: 'me/empty', private: true, default_branch: 'main' }]);
    if (p === '/repos/me/empty/branches') return json(route, []);
    if (p === `/repos/${REPO}`) return json(route, { full_name: REPO, default_branch: 'main' });
    if (p === `/repos/${REPO}/branches`) return json(route, [{ name: 'main' }]);
    if (p.startsWith(`/repos/${REPO}/git/trees/`)) return json(route, { truncated: false, tree: Object.keys(FILES).map(f => ({ path: f, type: 'blob', size: FILES[f].length })) });
    if (p === `/repos/${REPO}/git/ref/heads/main`) return json(route, { object: { sha: 'basesha' } });
    if (p === `/repos/${REPO}/git/refs` && m === 'POST') return json(route, { ref: body.ref }, 201);
    if (p === `/repos/${REPO}/pulls` && m === 'POST') return json(route, { number: 7, html_url: `https://github.com/${REPO}/pull/7` }, 201);
    const cm = p.match(new RegExp(`^/repos/${REPO}/contents/(.+)$`));
    if (cm) {
      const f = decodeURIComponent(cm[1]);
      if (m === 'PUT') return json(route, { content: { sha: 'newsha' }, commit: { sha: 'c0ffee1234' } });
      if (m === 'DELETE') return json(route, { commit: { sha: 'c0ffee1234' } });
      if (!(f in FILES)) return json(route, { message: 'Not Found' }, 404);
      if ((req.headers().accept || '').includes('raw')) return route.fulfill({ status: 200, headers: CORS, body: FILES[f] });
      return json(route, { type: 'file', path: f, sha: 'sha-' + f });
    }
    return json(route, { message: 'unmocked ' + p }, 404);
  });
}

const seed = (extra = {}) => ({
  'forge.cfg': JSON.stringify({ keys: { github: 'ghp_test', anthropic: 'sk-ant-test', openai: '', gemini: '' }, models: { anthropic: 'claude-test', openai: 'gpt-x', gemini: 'gem-x' }, provider: 'anthropic', approve: true, ...extra }),
  'forge.chats': JSON.stringify([{ id: 'c1', repo: REPO, base: 'main', direct: false, branch: null, prUrl: null, provider: 'anthropic', title: '', msgs: [], updated: Date.now() }]),
  'forge.cur': JSON.stringify('c1')
});
async function newPage(browser, base, width, storage) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 900 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.on('pageerror', e => ok(false, 'page error: ' + e.message));
  await page.goto(base);
  if (storage) { await page.evaluate(s => { localStorage.clear(); for (const k in s) localStorage.setItem(k, s[k]); }, storage); await page.reload(); }
  return { ctx, page };
}
const shot = (page, name) => SHOTS && page.screenshot({ path: path.join(SHOTS, name + '.png') });

async function testAgent(browser, base, width) {
  console.log(`agent flow @${width}px`);
  const log = [];
  const replies = [
    { status: 529 }, // overloaded once: retried automatically
    { content: [{ type: 'text', text: 'Reading.' }, { type: 'tool_use', id: 't1', name: 'read_file', input: { path: 'src/app.js' } }] },
    { content: [{ type: 'tool_use', id: 't2', name: 'edit_file', input: { path: 'src/app.js', old_string: "  return 'hi';", new_string: "  return 'hello';", message: 'Say hello' } }] },
    { content: [{ type: 'text', text: 'Changed **hello()** to return hello.' }] }
  ];
  const { ctx, page } = await newPage(browser, base, width, seed());
  await mockApis(page, log, replies);
  await page.fill('#inp', 'make hello say hello');
  await page.click('#send');
  const card = page.locator('.approve');
  await card.waitFor({ timeout: 5000 });
  ok(await card.locator('.de').count() === 1 && await card.locator('.ad').count() === 1, 'diff shows exactly one removed and one added line');
  ok((await card.locator('.hu').first().textContent()).startsWith('@@ line 1'), 'diff has a hunk header');
  ok((await card.locator('pre').textContent()).includes("  function hello() {"), 'diff shows context lines');
  await shot(page, `approve-${width}`);
  await card.locator('button[data-v="1"]').click();
  await page.locator('.msg.a', { hasText: 'Changed hello() to return hello.' }).waitFor({ timeout: 5000 });
  const put = log.find(r => r.m === 'PUT');
  ok(put && Buffer.from(put.body.content, 'base64').toString() === APP_JS.replace("'hi'", "'hello'"), 'PUT commits the edited file');
  ok(put && /^forge\/\d{8}-\d{6}$/.test(put.body.branch) && put.body.sha === 'sha-src/app.js', 'commit goes to a new forge/ branch with the file sha');
  ok(log.some(r => r.m === 'POST' && r.url.endsWith('/git/refs')), 'working branch created');
  const sent = log.filter(r => r.url === '/v1/messages').pop().body;
  ok(sent.messages.some(mm => mm.content.some(b => b.type === 'tool_result' && b.content.startsWith('Committed c0ffee1'))), 'commit result sent back to the model');
  ok((await page.locator('#title small').textContent()).startsWith('forge/'), 'title shows the working branch');
  ok(log.filter(r => r.url === '/v1/messages').length === 4 && await page.locator('.msg.err').count() === 0, 'overloaded (529) reply retried without an error');
  await shot(page, `done-${width}`);
  await ctx.close();
}

async function testChats(browser, base, width) {
  console.log(`chats list @${width}px`);
  const { ctx, page } = await newPage(browser, base, width, seed());
  await page.click('#bChats');
  const open = page.locator('#cList [data-c]'), del = page.locator('#cList [data-del]');
  const row = await page.locator('#cList .crow').boundingBox(), o = await open.boundingBox(), d = await del.boundingBox();
  ok(o.width > row.width * 0.75 && d.width < 60, 'chat title fills the row and the delete button stays small');
  await shot(page, `chats-${width}`);
  await del.click();
  ok(await del.textContent() === 'Sure?' && await del.evaluate(b => b.scrollWidth <= b.clientWidth), 'delete asks "Sure?" and the text fits');
  await del.click();
  ok(await open.count() === 0, 'second tap deletes the chat');
  await ctx.close();
}

async function testEmptyRepo(browser, base) {
  console.log('empty repo');
  const store = seed(), chats = JSON.parse(store['forge.chats']);
  chats[0].base = ''; // as saved by older versions
  store['forge.chats'] = JSON.stringify(chats);
  const { ctx, page } = await newPage(browser, base, 390, store);
  const log = [];
  await mockApis(page, log, [
    { content: [{ type: 'tool_use', id: 't1', name: 'edit_file', input: { path: 'README.md', old_string: '# Demo', new_string: '# Demo 2', message: 'Edit' } }] },
    { content: [{ type: 'text', text: 'Saved.' }] }
  ]);
  await page.click('#bNew');
  await page.click('#rList [data-r="me/empty"]');
  await page.locator('#rList .err').waitFor({ timeout: 5000 });
  ok((await page.locator('#rList .err a').getAttribute('href')) === 'https://github.com/me/empty/new/main' && !await page.isVisible('#rStart'), 'says the repo is empty and does not start a chat');
  await shot(page, 'empty-390');
  await page.click('#shRepo [data-close]');
  await page.fill('#inp', 'edit it');
  await page.click('#send');
  await page.locator('.approve button[data-v="1"]').click({ timeout: 5000 });
  await page.locator('.msg.a', { hasText: 'Saved.' }).waitFor({ timeout: 5000 });
  ok(log.some(r => r.m === 'PUT' && /^forge\//.test(r.body.branch)), 'an old chat without a base branch can save again');
  ok(await page.evaluate(() => JSON.parse(localStorage.getItem('forge.chats'))[0].base) === 'main', 'and keeps the default branch as its base');
  await page.click('#bNew');
  await page.click('#rList [data-r="me/demo"]');
  await page.click('#rStart');
  ok((await page.locator('#title small').textContent()).startsWith('main'), 'a repo with files still starts a chat on main');
  await ctx.close();
}

async function testFiles(browser, base, width) {
  console.log(`files @${width}px`);
  const { ctx, page } = await newPage(browser, base, width, seed());
  await mockApis(page, [], []);
  await page.click('#bFiles');
  await page.locator('#fBody [data-d="src"]').waitFor({ timeout: 5000 });
  ok(await page.locator('#fBody [data-f="README.md"]').count() === 1, 'root lists README.md');
  await page.click('#fBody [data-d="src"]');
  ok(await page.locator('#fBody [data-d="src/util"]').count() === 1 && await page.locator('#fBody [data-f="src/app.js"]').count() === 1, 'src/ lists util/ and app.js');
  await page.fill('#fFilter', 'math');
  ok(await page.locator('#fBody [data-f]').count() === 1, 'filter finds src/util/math.js');
  await page.fill('#fFilter', '');
  await page.click('#fBody [data-f="src/app.js"]');
  await page.locator('.code span').first().waitFor({ timeout: 5000 });
  ok(await page.locator('.code span').count() === 6, 'viewer shows 6 lines');
  await shot(page, `files-${width}`);
  await page.click('#fMention');
  ok(await page.inputValue('#inp') === '@src/app.js ', 'Mention puts @path in the composer');
  ok(!(await page.locator('#shFiles').getAttribute('class')).includes('on'), 'files sheet closes');
  await ctx.close();
}

async function testVault(browser, base) {
  console.log('passphrase vault');
  const { ctx, page } = await newPage(browser, base, 390, seed());
  await mockApis(page, [], []);
  await page.click('#bSet');
  await page.fill('#kPass', 'short');
  await page.click('#bSave');
  ok((await page.textContent('#setErr')).includes('at least 8'), 'short passphrase rejected');
  await page.fill('#kPass', 'correct horse battery');
  await page.click('#bSave');
  await page.waitForFunction(() => !document.getElementById('shSet').classList.contains('on'), null, { timeout: 15000 });
  const stored = await page.evaluate(() => localStorage.getItem('forge.cfg'));
  ok(!stored.includes('sk-ant-test') && !stored.includes('ghp_test') && JSON.parse(stored).vault?.data, 'keys stored encrypted only');
  await page.reload();
  ok((await page.locator('#shLock').getAttribute('class')).includes('on'), 'unlock sheet shown on load');
  await shot(page, 'lock-390');
  await page.fill('#lPass', 'wrong passphrase');
  await page.click('#lGo');
  await page.locator('#lErr', { hasText: 'Wrong passphrase.' }).waitFor({ timeout: 15000 });
  ok(true, 'wrong passphrase rejected');
  await page.fill('#lPass', 'correct horse battery');
  await page.click('#lGo');
  await page.waitForFunction(() => !document.getElementById('shLock').classList.contains('on'), null, { timeout: 15000 });
  await page.click('#bSet');
  ok(await page.inputValue('#kAn') === 'sk-ant-test' && await page.inputValue('#kGh') === 'ghp_test', 'keys restored after unlock');
  // changing a key re-encrypts with the same passphrase
  await page.fill('#kOa', 'sk-openai-new');
  await page.click('#bSave');
  await page.waitForFunction(() => !document.getElementById('shSet').classList.contains('on'), null, { timeout: 15000 });
  const stored2 = await page.evaluate(() => localStorage.getItem('forge.cfg'));
  ok(!stored2.includes('sk-openai-new') && JSON.parse(stored2).vault.data !== JSON.parse(stored).vault.data, 'edited keys re-encrypted');
  // model list error is shown inline
  await page.click('#bSet');
  await page.click('[data-load="anthropic"]');
  await page.locator('#setErr', { hasText: 'invalid x-api-key' }).waitFor({ timeout: 5000 });
  ok(true, 'model-list error shown inline');
  await page.fill('#kAn', 'sk-ant-models');
  await page.click('[data-load="anthropic"]');
  await page.locator('#sAn').waitFor({ state: 'visible', timeout: 5000 });
  ok(await page.locator('#sAn option').count() === 4, 'model picker lists every loaded model');
  await page.selectOption('#sAn', 'claude-b');
  ok(await page.inputValue('#mAn') === 'claude-b', 'picking a model fills the field');
  await ctx.close();
}

async function testFallback(browser, base) {
  console.log('overloaded model: fallback and Retry');
  const busy = [{ status: 503 }, { status: 503 }, { status: 503 }, { status: 503 }]; // first try + 3 retries
  // With a fallback model set, Forge switches to it and stays on it for the rest of the run.
  let log = [];
  let { ctx, page } = await newPage(browser, base, 390, seed({ fallback: { anthropic: 'claude-fb', openai: '', gemini: '' } }));
  await mockApis(page, log, [...busy,
    { content: [{ type: 'tool_use', id: 't1', name: 'read_file', input: { path: 'README.md' } }] },
    { content: [{ type: 'text', text: 'Fallback answer.' }] }]);
  await page.fill('#inp', 'hi');
  await page.click('#send');
  await page.locator('.msg.a', { hasText: 'Fallback answer.' }).waitFor({ timeout: 10000 });
  const models = log.filter(r => r.url === '/v1/messages').map(r => r.body.model);
  ok(models.join() === 'claude-test,claude-test,claude-test,claude-test,claude-fb,claude-fb', 'switches to the fallback model and keeps it for the next step');
  ok((await page.locator('.msg.note').textContent()).includes('using claude-fb instead') && await page.locator('.msg.err').count() === 0, 'chat notes the switch, no error');
  await shot(page, 'fallback-390');
  await ctx.close();
  // Without a fallback, the error offers a Retry button that runs the conversation again.
  log = [];
  ({ ctx, page } = await newPage(browser, base, 390, seed()));
  await mockApis(page, log, [...busy, { content: [{ type: 'text', text: 'Second time lucky.' }] }]);
  await page.fill('#inp', 'hi');
  await page.click('#send');
  const retry = page.locator('.msg.err [data-retry]');
  await retry.waitFor({ timeout: 10000 });
  ok((await page.locator('.msg.err').textContent()).includes('your setup is fine'), 'overload error says it is the provider, not the setup');
  await shot(page, 'retry-390');
  await retry.click();
  await page.locator('.msg.a', { hasText: 'Second time lucky.' }).waitFor({ timeout: 10000 });
  ok(await page.locator('.msg.err').count() === 0 && await page.locator('.msg.u').count() === 1, 'Retry replaces the error without adding a message');
  await ctx.close();
}

async function testOffline(browser, base) {
  console.log('service worker');
  const ctx = await browser.newContext({ serviceWorkers: 'allow' });
  const page = await ctx.newPage();
  await page.goto(base);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // now controlled by the worker, so the shell is cached
  await page.evaluate(() => navigator.serviceWorker.ready);
  await ctx.setOffline(true);
  await page.reload();
  ok(await page.title() === 'Forge' && await page.locator('#send').count() === 1, 'app shell loads offline');
  await ctx.close();
}

async function testCsp(browser, base) {
  console.log('connection limits');
  const { ctx, page } = await newPage(browser, base, 390);
  await page.route('https://example.com/**', r => r.fulfill({ status: 200, headers: CORS, body: 'x' }));
  ok(await page.evaluate(() => fetch('https://example.com/').then(() => false, () => true)), 'another host is blocked');
  await ctx.close();
}

async function testOldAddress(browser) {
  console.log('old address');
  const OLD = 'https://coshea321.github.io/', NEW = 'https://forge.cathalposhea.workers.dev/';
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  await ctx.route(OLD + '**', r => r.fulfill({ contentType: 'text/html', body: r.request().url().includes('/studious-fiesta/') ? html : 'neighbour' }));
  await ctx.route(NEW + '**', r => r.fulfill({ contentType: 'text/html', body: 'new home' }));
  const page = await ctx.newPage();
  await page.goto(OLD + 'fretwise/');
  await page.evaluate(async s => { for (const k in s) localStorage.setItem(k, s[k]); localStorage.setItem('fretwise', 'keep'); await caches.open('forge-shell-v1'); await caches.open('fretwise-v1'); }, seed());
  await page.goto(OLD + 'studious-fiesta/', { waitUntil: 'commit' });
  await page.waitForURL(NEW);
  ok(true, 'goes to the new address');
  await page.goto(OLD + 'fretwise/');
  const left = await page.evaluate(async () => [Object.keys(localStorage), await caches.keys()]);
  ok(JSON.stringify(left) === '[["fretwise"],["fretwise-v1"]]', 'Forge data erased there, other apps untouched ' + JSON.stringify(left));
  await ctx.close();
}

(async () => {
  syntaxCheck();
  const srv = await serve();
  const base = `http://localhost:${srv.address().port}/`;
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  try {
    await testAgent(browser, base, 390);
    await testAgent(browser, base, 1280);
    await testFiles(browser, base, 390);
    await testChats(browser, base, 390);
    await testFiles(browser, base, 1280);
    await testChats(browser, base, 1280);
    await testEmptyRepo(browser, base);
    await testVault(browser, base);
    await testFallback(browser, base);
    await testOffline(browser, base);
    await testCsp(browser, base);
    await testOldAddress(browser);
  } catch (e) { ok(false, e.stack); }
  await browser.close(); srv.close();
  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})();
