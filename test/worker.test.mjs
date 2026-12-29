// The real built worker against a fake browser: orders of events and a worker stopped halfway cannot be timed reliably in a real one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { main } from '../scripts/build.mjs';

const to = await mkdtemp(path.join(tmpdir(), 'edgekit-worker-'));
await main({ from: path.resolve('test/fixtures/modules'), to });
const code = await readFile(path.join(to, 'core/core/background.js'), 'utf8');
await rm(to, { recursive: true, force: true });

const ORIGIN = 'chrome-extension://self', tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
/** What outlives a worker: storage, registrations, locks. `hooks[name]` runs in place of an API call. */
function browser(local = {}) {
  const b = { local, session: {}, scripts: new Map(), hooks: {}, calls: [], fewest: Infinity, rules: [] };
  let chain = Promise.resolve();
  b.locks = { request: (name, fn) => { const r = chain.then(fn); chain = r.catch(() => {}); return r; } };
  const area = (box) => ({
    get: async (k) => { b.calls.push('get'); const keys = [k].flat(), out = structuredClone(Object.fromEntries(keys.filter((x) => x in b[box]).map((x) => [x, b[box][x]]))); await tick(); return out; },
    set: async (o) => { await tick(1); Object.assign(b[box], structuredClone(o)); },
    remove: async (k) => { for (const x of [k].flat()) delete b[box][x]; },
  });
  const api = (name, fn) => async (...a) => { b.calls.push(name); return b.hooks[name] ? b.hooks[name](...a) : fn(...a); };
  const low = () => { b.fewest = Math.min(b.fewest, b.scripts.size); };
  b.start = () => {
    const on = {}, event = (name) => ({ addListener: (f) => { (on[name] ??= []).push(f); } });
    const chrome = {
      storage: { local: area('local'), session: area('session') },
      permissions: { contains: async () => b.granted ?? true, onAdded: event('added'), onRemoved: event('removed') },
      scripting: {
        getRegisteredContentScripts: api('registered', async () => [...b.scripts.values()]),
        unregisterContentScripts: api('unregister', async (f) => { for (const id of f?.ids ?? [...b.scripts.keys()]) b.scripts.delete(id); low(); }),
        registerContentScripts: api('register', async (l) => { for (const s of l) { if (b.scripts.has(s.id)) throw new Error('duplicate id'); b.scripts.set(s.id, structuredClone(s)); } }),
        updateContentScripts: api('update', async (l) => { for (const s of l) b.scripts.set(s.id, { ...b.scripts.get(s.id), persistAcrossSessions: false, ...structuredClone(s) }); low(); }), // As Chromium: a missing persist flag turns it off.
        executeScript: api('execute', async () => []),
      },
      declarativeNetRequest: { updateEnabledRulesets: api('rulesets', async (r) => { b.enabled = r.enableRulesetIds; }), getDynamicRules: async () => b.rules, updateDynamicRules: async ({ addRules }) => { b.rules = addRules; } },
      contextMenus: { removeAll: async () => {}, create: (o, done) => { done?.(); }, onClicked: event('menu') },
      commands: { onCommand: event('command') }, omnibox: { onInputEntered: event('omnibox') }, tabs: { query: async () => [{ id: 1 }] },
      runtime: { onInstalled: event('installed'), onStartup: event('startup'), onMessage: event('message') },
    };
    vm.runInNewContext(code, { chrome, navigator: { locks: b.locks }, location: { origin: ORIGIN }, crypto, console: { error() {} }, URL, structuredClone });
    b.fire = (name, ...a) => (on[name] ?? []).forEach((f) => f(...a));
    b.send = (msg, origin = ORIGIN) => new Promise((r) => { const kept = (on.message ?? []).map((f) => f(msg, { origin, tab: { id: 1 } }, r)); if (!kept.includes(true)) r(undefined); });
    return b;
  };
  return b;
}
const install = async (local) => { const b = browser(local).start(); b.fire('installed', { reason: 'install' }); await tick(80); return b; };
const defaults = { css: true, wide: false, size: 19, theme: 'system', word: 'hello', sites: [] };

test('a setting saved while the worker is syncing is not overwritten', async () => {
  const b = await install();
  const syncing = b.send({ t: 'sync' });
  await tick(2); // The worker has read the settings and not yet written them back.
  await b.locks.request('settings', async () => { b.local['o:core'] = { ...b.local['o:core'], word: 'typed meanwhile' }; });
  await syncing;
  assert.equal(b.local['o:core'].word, 'typed meanwhile');
});
test('an update adds new options, keeps saved ones and repairs values that no longer fit', async () => {
  const b = await install({ 'o:core': { size: 24, theme: 'sepia', sites: 'a.com', word: 'mine' }, state: { off: ['x.com'] } });
  assert.deepEqual(b.local['o:core'], { ...defaults, size: 24, word: 'mine' });
  assert.deepEqual(b.local.state, { off: ['x.com'] });
});
test('a settings change never leaves a moment without registrations', async () => {
  const b = await install();
  assert.equal(b.scripts.size, 2);
  b.fewest = Infinity;
  b.local.state = { off: ['x.com'] };
  await b.send({ t: 'sync' });
  assert.ok(b.fewest > 0, 'all registrations were dropped');
  assert.ok(b.scripts.get('core.0').excludeMatches.includes('*://x.com/*'));
  b.local.state = {};
  await b.send({ t: 'sync' });
  assert.equal(b.scripts.get('core.0').excludeMatches?.length ?? 0, 0, 'site switched back on');
  assert.ok([...b.scripts.values()].every((s) => s.persistAcrossSessions), 'registrations must survive a restart');
});
test('a worker stopped halfway through a sync finishes it at the next browser start', async () => {
  const b = browser();
  b.hooks.register = () => new Promise(() => {});
  b.start().fire('installed', { reason: 'update' });
  await tick(60);
  assert.equal(b.scripts.size, 0);
  b.hooks = {};
  b.start().fire('startup');
  await tick(80);
  assert.equal(b.scripts.size, 2);
});
test('registrations lost by the browser come back at the next start', async () => {
  const b = await install();
  b.scripts.clear();
  b.start().fire('startup');
  await tick(80);
  assert.equal(b.scripts.size, 2);
});
test('starting the worker does nothing by itself, and a clean browser start only reads', async () => {
  const b = await install();
  b.calls = [];
  b.start();
  await tick(20);
  assert.deepEqual(b.calls, []);
  b.fire('startup');
  await tick(40);
  assert.deepEqual([...new Set(b.calls)], ['get', 'registered']);
});
test('one failing step does not skip the others, and the failure is reported', async () => {
  const b = await install();
  b.hooks.unregister = async () => { throw new Error('scripts failed'); };
  b.local.state = { on: false };
  const r = await b.send({ t: 'sync' });
  assert.equal(r.ok, false); assert.match(r.error, /scripts failed/);
  assert.equal(b.enabled.length, 0, 'rulesets still on');
  assert.equal(b.session.synced.on, false, 'module clean-up skipped');
});
test('withheld or partial site access does not unregister everything', async () => {
  const b = browser(); b.granted = false; // "On specific sites" in the browser settings.
  b.start().fire('installed', {}); await tick(80);
  assert.equal(b.scripts.size, 2);
});
test('an optional script is registered only while its access is granted', async () => {
  const b = await install({ 'o:core': { wide: true } });
  assert.ok(b.scripts.has('core.2'));
  b.granted = false; b.fire('removed'); await tick(80);
  assert.deepEqual([...b.scripts.keys()], ['core.0', 'core.1']);
  b.granted = true; b.fire('added'); await tick(80);
  assert.ok(b.scripts.has('core.2'));
});
test('sync and command are for the extension\'s own pages only', async () => {
  const b = await install();
  b.calls = [];
  for (const origin of ['https://evil.test', undefined, null]) {
    assert.ok(!(await b.send({ t: 'sync' }, origin ?? 'null'))?.ok);
    assert.ok(!(await b.send({ t: 'command', d: { id: 'core:mark', tab: { id: 9 } } }, origin ?? 'null'))?.ok);
  }
  assert.deepEqual(b.calls, []);
  assert.equal((await b.send({ t: 'command', d: { id: 'core:mark', tab: { id: 9 } } })).ok, true);
});
test('malformed messages get an answer or are ignored, never an exception', async () => {
  const b = await install();
  for (const msg of [null, undefined, 'x', {}, { t: 'command' }, { t: 'nope' }, { m: 'core' }, { m: 'core', t: 'nope' }, { m: 'core', t: 'constructor', d: 1 }, { m: 'core', t: '__proto__' }]) assert.ok(!(await b.send(msg))?.ok, JSON.stringify(msg));
  assert.equal((await b.send({ m: 'core', t: 'echo', d: 1 }, 'https://a.test')).value.data, 1);
});
test('switched off, nothing a page, menu or omnibox sends does any work', async () => {
  const b = await install({ state: { on: false } });
  assert.equal((await b.send({ m: 'core', t: 'echo' }, 'https://a.test')).ok, false);
  assert.equal((await b.send({ m: 'core', t: 'echo' })).ok, true, 'own pages keep working');
  b.fire('menu', { menuItemId: 'core:mark' }, { id: 1 }); b.fire('omnibox', 'x', 'currentTab'); b.fire('command', 'core:mark', { id: 1 });
  await tick(40);
  assert.deepEqual([b.session.menus, b.session.omnibox, b.session.commands], [undefined, undefined, undefined]);
});
