import assert from 'node:assert/strict';
/** Registration, site matching and messages of the shared core, with the fixture module. */
export default async ({ ctx, page, ext, sw, set, fake, serve }) => {
  const html = '<!doctype html><title>x</title><p>x';
  await ctx.route(/^https?:\/\/([\w.-]+\.test|\[::1\]|xn--[\w.-]+\.example\.test)(:\d+)?\//, (r) => r.fulfill({ contentType: 'text/html', body: r.request().url().includes('/outer') ? `${html}<iframe src="https://frame.test/inner"></iframe>` : html }));
  const ran = async (url) => { await page.goto(url); return page.waitForFunction(() => document.documentElement.dataset.core, null, { timeout: 700 }).then(() => true, () => false); };
  const outline = () => page.evaluate(() => getComputedStyle(document.documentElement).outlineStyle);
  await set();
  assert.ok(await ran('https://www.example.test/')); assert.equal(await outline(), 'solid');

  // Options and sites switched off and on again: nothing from the earlier registration may stick.
  await set({ css: false }, { off: ['example.test', '[::1]', 'bücher.example.test'] });
  for (const u of ['https://example.test/', 'https://www.example.test/', 'http://mail.example.test:8080/', 'http://[::1]:81/']) assert.equal(await ran(u), false, u);
  const local = serve('/plain', html);
  assert.ok(await ran(local), 'other sites keep working');
  await set({}, { off: ['127.0.0.1', 'xn--bcher-kva.example.test'] });
  assert.equal(await ran(local), false, 'IP address, any port');
  assert.equal(await ran('https://bücher.example.test/'), false, 'international name');
  for (const u of ['https://example.test/', 'http://[::1]:81/']) assert.ok(await ran(u), u);
  assert.equal(await outline(), 'none'); // [::1] is not in the stylesheet's matches

  // A switched-off site includes the frames it embeds; the same frame elsewhere still runs.
  const inFrame = async (url) => {
    await page.goto(url);
    const frame = page.frames().find((f) => f.url().includes('/inner'));
    return frame.waitForFunction(() => document.documentElement.dataset.core, null, { timeout: 700 }).then(() => true, () => false);
  };
  await set({}, { off: ['example.test'] });
  assert.equal(await inFrame('https://example.test/outer'), false, 'frame inside a switched-off site');
  assert.ok(await inFrame('https://other.test/outer'), 'frame inside another site');

  // Network rules: the off list includes IPv6 and international names, which the rules API refuses unless converted.
  await set({}, { off: ['[::1]', 'bücher.example.test', 'example.test'] });
  const outcome = (url) => ext.evaluate((u) => chrome.declarativeNetRequest.testMatchOutcome({ url: u, type: 'main_frame' }).then((r) => r.matchedRules.length), url);
  assert.deepEqual([await outcome('http://[::1]:81/'), await outcome('https://xn--bcher-kva.example.test/'), await outcome('https://other.test/')], [1, 1, 0]);

  // A hostile page drives the content script: only the module's own message types get through.
  await set();
  await ran('https://example.test/');
  const id = await ext.evaluate(() => chrome.tabs.query({}).then((t) => t.find((x) => x.url?.startsWith('https://example.test')).id));
  await page.evaluate((id) => dispatchEvent(new CustomEvent('attack', { detail: id })), id);
  await page.waitForFunction(() => document.documentElement.dataset.attack);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.attack), '[false,false,false,true]');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.marked), undefined, 'a page ran a command');
  // Switched off while that page stays open.
  await set({}, { on: false });
  await page.evaluate((id) => { delete document.documentElement.dataset.attack; dispatchEvent(new CustomEvent('attack', { detail: id })); }, id);
  await page.waitForFunction(() => document.documentElement.dataset.attack);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.attack), '[false,false,false,false]');

  // Disabling and enabling the extension reloads registrations from disk without an install event, as a browser restart does.
  await set({}, { off: ['127.0.0.1'] });
  const extId = sw.url().split('/')[2], admin = await ctx.newPage();
  await admin.goto('chrome://extensions');
  await admin.evaluate(async (id) => { await chrome.management.setEnabled(id, false); await chrome.management.setEnabled(id, true); }, extId);
  await page.waitForTimeout(300);
  assert.ok(await ran('https://example.test/'), 'registered after a reload');
  assert.equal(await ran(local), false, 'with the same exclusions');
};
