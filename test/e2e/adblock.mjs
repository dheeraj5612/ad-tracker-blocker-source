import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile, readdir } from 'node:fs/promises';

const rulesDir = new URL('../../src/modules/adblock/rules/', import.meta.url);
const GIF = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');
// `.ad-banner-box` is a generic rule, `.advert-wrapper` a generic one that 1cloudfile.com excepts,
// `.promotedlink` belongs to reddit.com only.
const PAGE = `<!doctype html><title>t</title><style>div{display:block}</style>
<div class="ad-banner-box">generic</div><div class="advert-wrapper">excepted</div>
<div class="promotedlink">site</div><div class="content">content</div>`;
// Real filters: a `set` scriptlet, a `:style()` rule and a procedural `:has-text()` rule, each for one site.
const PAGES = {
  'angrybirdsnest.com': '<!doctype html><script>window.adblock = true; window.seenByPage = window.adblock;</script>',
  'www.mediafire.com': '<!doctype html><div class="center">styled</div>',
  'link1s.gdn': '<!doctype html><script>window.blurred = true; window.seenByPage = window.blurred;</script>',
  'peliculasmx.net': '<!doctype html><div class="selected">Ads</div><div class="selected">Film</div>',
};

export default async ({ ctx, page, sw, set }) => {
  let hits = [];
  let delay = 0;
  await ctx.route(/^https:\/\//, async (r) => {
    const url = r.request().url();
    if (delay) await new Promise((done) => setTimeout(done, delay));
    hits.push(url);
    const type = r.request().resourceType();
    return r.fulfill(type === 'document' ? { contentType: 'text/html', body: PAGES[new URL(url).hostname] ?? PAGE }
      : type === 'image' ? { contentType: 'image/gif', body: GIF }
        : { contentType: 'application/javascript', body: 'window.ran = (window.ran || 0) + 1', headers: { 'access-control-allow-origin': '*' } });
  });
  const visit = async (url) => { await page.goto(url); await page.waitForLoadState('load'); };
  /** Load a script into the current page → 'loaded' | 'blocked'. */
  const script = (src) => page.evaluate((src) => new Promise((done) => {
    const s = document.createElement('script');
    s.src = src; s.onload = () => done('loaded'); s.onerror = () => done('blocked');
    document.head.append(s);
  }), src);
  const reached = async (url) => { hits = []; const result = await script(url); return { result, network: hits.includes(url) }; };
  const BLOCKED = { result: 'blocked', network: false }, STANDIN = { result: 'loaded', network: false }, ALLOWED = { result: 'loaded', network: true };
  const shown = (sel) => page.locator(sel).isVisible();
  const hidden = (sel) => page.locator(sel).waitFor({ state: 'hidden', timeout: 5000 });
  const available = () => sw.evaluate(() => chrome.declarativeNetRequest.getAvailableStaticRuleCount());

  // Chromium accepted every static rule that ships: the budget used equals the rules in the files.
  let shipped = 0;
  for (const f of await readdir(rulesDir)) shipped += JSON.parse(await readFile(new URL(f, rulesDir), 'utf8')).length;
  await set({}, { on: false });
  const free = await available();
  await set({ gpc: true });
  assert.equal(free - await available(), shipped, 'every rule loaded');
  await set();
  assert.ok(shipped <= 30_000, `${shipped} rules fit the guaranteed budget`);

  // Blocked and allowed requests.
  await visit('https://site.test/');
  assert.deepEqual(await reached('https://static.hotjar.com/c/hotjar.js'), BLOCKED, 'tracker blocked');
  assert.deepEqual(await reached('https://cdn.example.test/library.js'), ALLOWED, 'ordinary script allowed');
  const gpt = 'https://securepubads.g.doubleclick.net/tag/js/gpt.js';
  assert.deepEqual(await reached(gpt), STANDIN, 'ad script replaced');
  assert.equal(await page.evaluate(() => typeof window.googletag?.pubads), 'function', 'by one that pages can call');
  // A redirected script runs the empty stand-in: it "loads" without ever reaching the network.
  assert.deepEqual(await reached('https://intellipopup.com/p.js'), STANDIN, 'neutral redirect');

  // Video players and pages that wait for an ad or analytics script get a working substitute.
  await visit('https://www.drphil.com/');
  assert.deepEqual(await reached('https://imasdk.googleapis.com/js/sdkloader/ima3.js'), STANDIN, 'video ad SDK replaced');
  assert.equal(await page.evaluate(() => typeof window.google?.ima?.AdsLoader), 'function', 'and usable');
  const standin = await sw.evaluate(() => `chrome-extension://${chrome.runtime.id}/modules/adblock/static/standins/noop.js`);
  assert.equal((await reached(standin)).result, 'blocked', 'a page cannot use the stand-ins to detect the extension');

  // Sites on the malware list do not open, unless that option is off.
  await assert.rejects(page.goto('https://www.vlc.de/'), /ERR_BLOCKED_BY_CLIENT/);
  await page.waitForURL('chrome-error://chromewebdata/');
  await set({ badware: false });
  await visit('https://www.vlc.de/');
  await set();

  // Pop-ups: the listed address is closed, also when it comes after a redirect; anything else stays.
  await visit('https://site.test/');
  const open = async (url, then) => {
    const [tab] = await Promise.all([ctx.waitForEvent('page'), page.evaluate(([url, then]) => { const w = window.open(url); if (then) setTimeout(() => { w.location.href = then; }, 300); }, [url, then])]);
    for (let i = 0; i < 15 && !tab.isClosed(); i++) await page.waitForTimeout(100);
    const closed = tab.isClosed();
    if (!closed) await tab.close();
    return closed;
  };
  const POPUP = 'https://www.11x11.com/land?x=1';
  assert.equal(await open(POPUP), true, 'ad pop-up closed');
  assert.equal(await open('about:blank', POPUP), true, 'closed after a detour');
  assert.equal(await open('https://shop.test/'), false, 'ordinary new tab stays');
  await page.evaluate((href) => { const a = Object.assign(document.createElement('a'), { href, id: 'link', textContent: 'link' }); document.body.append(a); }, POPUP);
  for (const button of ['middle', 'left']) {
    if (button === 'left') await page.evaluate(() => { document.querySelector('#link').target = '_blank'; });
    const [tab] = await Promise.all([ctx.waitForEvent('page'), page.click('#link', { button })]);
    await page.waitForTimeout(700);
    assert.equal(tab.isClosed(), false, `a link opened on purpose stays: ${button} click`);
    await tab.close();
  }
  await page.mouse.move(0, 0);
  await visit('https://site.test/');
  await set({ popups: false });
  assert.equal(await open(POPUP), false, 'option off');
  await set({}, { off: ['site.test'] });
  assert.equal(await open(POPUP), false, 'site off');
  await set();
  await visit(POPUP);
  assert.equal(page.url(), POPUP, 'only pop-ups: the address itself can be opened');

  // Cosmetic filtering: generic, site-specific only on its site, and exceptions.
  await hidden('.ad-banner-box');
  await hidden('.advert-wrapper');
  assert.ok(await shown('.promotedlink'), 'reddit selector does not reach other sites');
  assert.ok(await shown('.content'));
  await visit('https://www.reddit.com/');
  await hidden('.promotedlink');
  assert.ok(await shown('.content'));
  await visit('https://1cloudfile.com/');
  await hidden('.ad-banner-box');
  assert.ok(await shown('.advert-wrapper'), 'generic selector excepted on this site');
  await visit('https://10.com.au/');
  assert.ok(await shown('.ad-banner-box'), '$generichide site keeps generic boxes');

  // An exception in the lists: the ad script is allowed on the site that needs it.
  await visit('https://www.nycgo.com/');
  assert.deepEqual(await reached(gpt), ALLOWED, 'exception applies');

  // Tracking parameters.
  await visit('https://site.test/p?utm_source=a&id=1&fbclid=b');
  assert.equal(page.url(), 'https://site.test/p?id=1');

  // Global Privacy Control, header and property. Header changes are only visible to a real server.
  const headers = [];
  const server = http.createServer((q, s) => { headers.push(q.headers['sec-gpc']); s.writeHead(200, { 'content-type': 'text/html' }); s.end(PAGE); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const local = `http://127.0.0.1:${server.address().port}/`;
  try {
    await visit(local);
    assert.equal(headers.at(-1), undefined, 'no header by default');
    await set({ gpc: true });
    await visit(local);
    assert.equal(headers.at(-1), '1', 'Sec-GPC header');
    assert.equal(await page.evaluate(() => navigator.globalPrivacyControl), true);
    await set({ gpc: false, cosmetic: false, params: false });
    await visit(local);
    assert.equal(headers.at(-1), undefined, 'no header when switched off');
    assert.notEqual(await page.evaluate(() => navigator.globalPrivacyControl), true);
    assert.ok(await shown('.ad-banner-box'), 'cosmetic off');
    await set({ gpc: true }, { off: ['127.0.0.1'] });
    await visit(local);
    assert.equal(headers.at(-1), undefined, 'no header on a site that is off');
  } finally { server.close(); }

  // The per-site switch turns off blocking, hiding and stripping there, and only there.
  await set({}, { off: ['site.test', 'reddit.com'] });
  await visit('https://site.test/p?utm_source=a');
  assert.equal(page.url(), 'https://site.test/p?utm_source=a', 'parameters kept');
  assert.deepEqual(await reached(gpt), ALLOWED, 'site off allows ads');
  assert.ok(await shown('.ad-banner-box'));
  await visit('https://www.reddit.com/');
  await page.waitForTimeout(300);
  assert.ok(await shown('.promotedlink'), 'site-specific hiding off');
  // Frames follow the page they are in.
  const framed = async (host) => {
    await visit(`https://${host}/`);
    await page.evaluate(() => new Promise((done) => { const f = document.createElement('iframe'); f.src = 'https://old.reddit.com/'; f.onload = done; document.body.append(f); }));
    await page.waitForTimeout(300);
    return page.frames().at(-1).locator('.promotedlink').isVisible();
  };
  await set({}, { off: ['site.test'] });
  assert.equal(await framed('site.test'), true, 'no site-specific hiding in a frame of a site that is off');
  assert.equal(await framed('other.test'), false, 'the same frame elsewhere');
  await visit('https://other.test/');
  assert.deepEqual(await reached(gpt), STANDIN, 'still on elsewhere');
  await hidden('.ad-banner-box');

  // Scriptlets run before the page's own script; :style() and procedural filters reach only their site.
  const seenByPage = async (url = 'https://angrybirdsnest.com/') => { await visit(url); return page.evaluate(() => window.seenByPage); };
  const registered = () => sw.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).filter((s) => s.id.startsWith('adblock.scriptlets.')).flatMap((s) => s.matches));
  const waitForRegistration = async () => { for (let i = 0; i < 50 && !(await registered()).length; i++) await page.waitForTimeout(100); };
  const margin = async () => { await visit('https://www.mediafire.com/'); await page.waitForTimeout(300); return page.$eval('.center', (e) => getComputedStyle(e).marginTop); };
  const film = page.locator('.selected', { hasText: 'Film' }), ads = page.locator('.selected', { hasText: 'Ads' });
  await set();
  // A listed site is registered when first visited, in the time its server takes to answer.
  delay = 60;
  assert.equal(await seenByPage(), false, 'in time on the first visit');
  assert.equal(await seenByPage('https://link1s.gdn/'), false, 'a `name.*` filter, on an ending no list names');
  delay = 0;
  await waitForRegistration();
  const matches = await registered();
  assert.ok(matches.includes('*://*.angrybirdsnest.com/*') && matches.length < 20, `only visited listed sites: ${matches}`);
  assert.equal(await seenByPage(), false, 'scriptlet holds the flag');
  assert.ok(!JSON.stringify(await sw.evaluate(() => chrome.storage.local.get())).includes('angrybirds'), 'visited sites are not written to disk');
  assert.equal(await margin(), '50px', ':style() applied');
  await visit('https://peliculasmx.net/');
  await ads.first().waitFor({ state: 'hidden', timeout: 5000 });
  assert.ok(await film.isVisible(), 'only the matching element');
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div class="selected">More Ads</div>'));
  await page.locator('.selected', { hasText: 'More Ads' }).waitFor({ state: 'hidden', timeout: 5000 });
  await set({ scriptlets: false });
  assert.equal(await seenByPage(), true, 'scriptlets option off');
  await set({}, { off: ['angrybirdsnest.com', 'mediafire.com', 'peliculasmx.net'] });
  assert.equal(await seenByPage(), true, 'no scriptlet on a site that is off');
  assert.equal(await margin(), '0px');
  await visit('https://peliculasmx.net/');
  await page.waitForTimeout(300);
  assert.ok(await ads.isVisible(), 'no procedural hiding on a site that is off');
  await set();
  assert.equal(await seenByPage(), false, 'registered again from the remembered sites');

  // The extension's own switch.
  await set({}, { on: false });
  await visit('https://other.test/p?utm_source=a');
  assert.equal(page.url(), 'https://other.test/p?utm_source=a');
  assert.deepEqual(await reached(gpt), ALLOWED, 'switched off blocks nothing');
  assert.ok(await shown('.ad-banner-box'));
  await visit('https://www.reddit.com/');
  await page.waitForTimeout(300);
  assert.ok(await shown('.promotedlink'));
  assert.equal(await seenByPage(), true, 'no scriptlet when switched off');
};
