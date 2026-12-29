// Runs each test/e2e/<id>.mjs in a fresh Chromium with only the dist/<id> extension loaded. Filter: node test/e2e.mjs json dark
// Tests are independent, so JOBS (default 3) run at once, each with its own browser and server.
// A long test can be split: <id>.<part>.mjs also runs against dist/<id>. An id found in test/fixtures/modules is built for the test only.
import { chromium } from 'playwright';
import { readdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { existsSync } from 'node:fs';
import { main } from '../scripts/build.mjs';

const only = process.argv.slice(2);
const files = (await readdir('test/e2e')).filter((f) => f.endsWith('.mjs') && (!only.length || only.includes(f.slice(0, -4)) || only.includes(f.split('.')[0])));
if (!files.length) { console.error(`no e2e test matches: ${only.join(', ')}`); process.exit(1); }
const fixtures = path.resolve('test/fixtures/modules'), fixtureDist = await mkdtemp(path.join(tmpdir(), 'edgekit-fixtures-'));
if (existsSync(fixtures)) await main({ from: fixtures, to: fixtureDist });
let passed = 0;
async function runOne(f) {
  const name = f.slice(0, -4), id = name.split('.')[0], dist = existsSync(path.join(fixtureDist, id)) ? path.join(fixtureDist, id) : path.resolve('dist', id), dir = await mkdtemp(path.join(tmpdir(), 'edgekit-'));
  const routes = new Map();
  const server = http.createServer((q, s) => { const r = routes.get(q.url.split('?')[0]); s.writeHead(r ? 200 : 404, { 'content-type': r?.type ?? 'text/html' }); s.end(r?.body ?? ''); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  // About 1 in 50 test browsers starts without loading the extension at all (its list of extensions is empty), so another is tried, and reported.
  let ctx, worker;
  for (let n = 1; !worker; n++) {
    ctx = await chromium.launchPersistentContext(path.join(dir, `${n}`), { channel: 'chromium', headless: true, args: ['--no-proxy-server', `--disable-extensions-except=${dist}`, `--load-extension=${dist}`] });
    worker = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker', { timeout: 10_000 }).catch(() => null);
    if (worker) break;
    console.log(`     ${name}: browser ${n} started without the extension`);
    await ctx.close();
    if (n === 3) { console.log(`FAIL ${name}`); server.close(); return; }
  }
  try {
    const sw = worker;
    const ext = await ctx.newPage();
    await ext.goto(`chrome-extension://${sw.url().split('/')[2]}/popup/popup.html`);
    /** Apply options: await set({ openDepth: 1 }). Second argument is the state: { on: false } or { off: ['host'] }. */
    const set = async (options = {}, state = {}) => {
      const r = await ext.evaluate(async ([id, options, state]) => {
        await chrome.storage.local.set({ state, [`o:${id}`]: options });
        return chrome.runtime.sendMessage({ t: 'sync' });
      }, [id, options, state]);
      if (!r.ok) throw new Error(`sync failed: ${r.error}`);
    };
    const serve = (url, body, type) => { routes.set(url, { body, type }); return base + url; };
    /** Serve fake HTML for a real host: await fake('https://www.youtube.com/**', html) */
    const fake = (glob, body, contentType = 'text/html') => ctx.route(glob, (r) => r.fulfill({ body, contentType }));
    const page = await ctx.newPage();
    await (await import(`./e2e/${f}`)).default({ ctx, page, ext, sw, set, serve, fake, base });
    passed++; console.log(`ok   ${name}`);
  } catch (e) { console.log(`FAIL ${name}\n${e.stack}`); }
  await ctx.close(); server.close(); await rm(dir, { recursive: true, force: true });
}
const todo = [...files];
await Promise.all(Array.from({ length: Math.max(1, Number(process.env.JOBS) || 3) }, async () => { while (todo.length) await runOne(todo.shift()); }));
await rm(fixtureDist, { recursive: true, force: true });
console.log(`${passed}/${files.length} passed`);
process.exit(passed === files.length ? 0 : 1);
