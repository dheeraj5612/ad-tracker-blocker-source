// Shared by the core.*.mjs popup tests: the fixture module's popup, opened while a normal page is the active tab.
import assert from 'node:assert/strict';
export default async ({ ctx, page, ext, set }) => {
  for (const p of [page, ext]) p.setDefaultTimeout(5000);
  await ctx.route(/^https:\/\/[\w.-]+\//, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><p>x' }));
  const KEY = 'o:core', stored = () => ext.evaluate(async () => { const a = await chrome.storage.local.get(); return { ...a, synced: (await chrome.storage.session.get('synced')).synced }; });
  const until = async (what, ok) => { for (let i = 0; i < 60; i++) { const s = await stored(); if (ok(s)) return s; await new Promise((r) => setTimeout(r, 50)); } assert.fail(`${what}: ${JSON.stringify(await stored())}`); };
  /** `stub` is run in the popup once it is open, to stand in for the browser's prompt or a failure. */
  const open = async (url, stub) => {
    if (url) await page.goto(url);
    await page.bringToFront();
    await ext.reload();
    await ext.waitForFunction(() => document.querySelector('h1,#name').textContent && !document.querySelector('#opts').hidden);
    await ext.waitForTimeout(150);
    if (stub) await ext.evaluate(stub);
  };
  const visible = (sel) => ext.locator(sel).isVisible();
  const field = (name) => ext.getByLabel(name, { exact: true });
  await set();
  await open('https://www.example.test/');
  return { KEY, stored, until, open, visible, field };
};
